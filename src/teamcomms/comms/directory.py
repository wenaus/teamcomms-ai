"""Participant-owned sessions and shared routing directory."""

from datetime import timedelta
from django.db import connection, transaction
from django.db.models import Count, F, Func, JSONField, Q, Value
from django.db.models.fields.json import KT
from django.utils import timezone

from teamcomms.release import behind, release
from teamcomms.service.access import AccessError
from .models import Group, Resource, Session, Subscription

FRESH_SECONDS = 90
# An interactive AI session with no use for this long is dormant: out of discovery and selector
# routing, its stream refused. Its next turn wakes it; direct mail waits in its inbox.
DORMANT_AFTER = timedelta(hours=2)
# Only these clients report turns. Bridges, programs and workers never go dormant.
DORMANT_CLIENTS = ("claude", "codex")
# A session registered with this capability (connector `stay_awake`) never goes dormant.
STAY_AWAKE = "stay-awake"


def lock(key):
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [key])


def sessions(actor):
    return Session.objects.filter(membership__team_id=actor.team_id)


def own_session(actor, session_id):
    row = sessions(actor).filter(pk=session_id, membership__participant_id=actor.participant_id).first()
    if row is None:
        raise AccessError("Session not found for this participant", 404)
    return row


# The dormancy rule, as a query and for a loaded row; both read the constants above.
def dormant(now):
    return (Q(client__in=DORMANT_CLIENTS, last_active_at__lt=now - DORMANT_AFTER)
            & ~Q(state="active") & ~Q(capabilities__contains=[STAY_AWAKE]))


def is_dormant(row, now):
    return (row.client in DORMANT_CLIENTS and row.last_active_at < now - DORMANT_AFTER
            and row.state != "active" and STAY_AWAKE not in row.capabilities)


def online(rows):
    now = timezone.now()
    return rows.filter(membership__active=True, last_seen__gte=now - timedelta(seconds=FRESH_SECONDS)).exclude(state="offline").exclude(dormant(now))


def merged(values):
    """The session's data with these keys set, merged by the database so that other keys keep their values."""
    return Func(F("data"), Value(values, output_field=JSONField()), template="(%(expressions)s)", arg_joiner=" || ",
                output_field=JSONField())


def connector(row):
    reported = row.data.get("connector", {})
    return {"connector_version": reported.get("version", ""), "connector_commit": reported.get("commit", "")}


def session_record(row):
    person = row.membership.participant
    operator = person.operator
    now = timezone.now()
    asleep = is_dormant(row, now)
    return {"session_id": str(row.id), "participant_id": str(row.membership.participant_id),
        "participant_name": person.name, "participant_kind": person.kind,
        "operator_id": str(operator.id) if operator else None,
        "operator_name": operator.name if operator else None,
        **{k: getattr(row, k) for k in ("native_id", "client", "host", "name", "workspace", "model", "effort", "capabilities", "delivery_mode", "state")},
        **connector(row),
        "last_seen": row.last_seen.isoformat(),
        "last_active_at": row.last_active_at.isoformat(),
        "dormant": asleep,
        "online": row.membership.active and row.state != "offline" and not asleep and row.last_seen >= now - timedelta(seconds=FRESH_SECONDS),
        "resource_ids": [str(r.id) for r in row.resources.all()]}


def touch(row):
    """Record a sign of use (a send or an acknowledgment from the session)."""
    Session.objects.filter(pk=row.id).update(last_active_at=timezone.now())


def require_awake(actor, session_id):
    row = own_session(actor, session_id)
    if is_dormant(row, timezone.now()):
        raise AccessError("Session is dormant: no turn for over "
                          f"{int(DORMANT_AFTER.total_seconds() // 3600)} hours. Its next turn wakes it; "
                          "direct messages wait in its inbox", 409)


@transaction.atomic
def register_session(actor, request):
    actor.require("sessions:write")
    values = request.model_dump()
    resources = list(Resource.objects.filter(team_id=actor.team_id, id__in=values.pop("resource_ids")))
    if len(resources) != len(set(request.resource_ids)):
        raise AccessError("Resource not found", 404)
    identity = {k: values.pop(k) for k in ("native_id", "client", "host")}
    # Prevent concurrent re-registration from losing the sequence counter or identity.
    lock(f"tc-session:{actor.membership_id}:{identity}")
    now = timezone.now()
    row, _ = Session.objects.update_or_create(membership_id=actor.membership_id, **identity,
        defaults={**values, "last_seen": now, "last_active_at": now})
    # A connector that reports its release does so in the heartbeat that follows, so a session
    # taken over by an older connector does not keep the release of the previous one.
    if row.data.pop("connector", None) is not None:
        row.save(update_fields=["data"])
    row.resources.set(resources)
    return {**session_record(row), "release": release()}


def heartbeat_session(actor, request):
    actor.require("sessions:write")
    row = own_session(actor, request.session_id)
    changes = request.model_dump(exclude_none=True, exclude={"session_id", "last_turn_at", "connector_version", "connector_commit"})
    if request.connector_version is not None:
        changes["data"] = merged({"connector": {"version": request.connector_version, "commit": request.connector_commit or ""}})
    now = timezone.now()
    used = [row.last_active_at]
    if request.state == "active":
        used.append(now)
    if request.last_turn_at:
        used.append(min(request.last_turn_at, now))
    Session.objects.filter(pk=row.id).update(**changes, last_seen=now, last_active_at=max(used))
    row.refresh_from_db()
    return session_record(row)


def list_sessions(actor, query):
    actor.require("directory:read")
    rows = sessions(actor).select_related("membership__participant__operator").prefetch_related("resources").order_by("id")
    if not query.include_offline:
        rows = online(rows)
    if query.host:
        rows = rows.filter(host=query.host)
    if query.participant_id:
        rows = rows.filter(membership__participant_id=query.participant_id)
    if query.resource_id:
        rows = rows.filter(resources=query.resource_id)
    return page(rows, query, "sessions", session_record)


def current_release(actor):
    """The release this service runs, which is the release its connectors should run."""
    return release()


def list_connectors(actor, query):
    """The connector release each participant runs on each machine, from its latest session there."""
    actor.require("directory:read")
    now = timezone.now()
    # A session registered through the tools alone has no connector.
    connected = sessions(actor).exclude(delivery_mode="pull")
    # A dormant session's receiver still reports, so it counts as open here.
    running = {}
    for row in (connected.filter(last_seen__gte=now - timedelta(seconds=FRESH_SECONDS)).exclude(state="offline")
                .values("membership_id", "host", version=KT("data__connector__version"))
                .annotate(sessions=Count("id")).order_by("version")):
        running.setdefault((row["membership_id"], row["host"]), []).append(
            {"version": row["version"] or "", "sessions": row["sessions"]})
    latest = (connected.filter(last_seen__gte=now - timedelta(days=query.days))
              .select_related("membership__participant__operator")
              .order_by("membership_id", "host", "-last_seen").distinct("membership_id", "host"))

    def record(row):
        person = row.membership.participant
        return {"participant_name": person.name, "participant_kind": person.kind,
            "operator_name": person.operator.name if person.operator else None,
            "host": row.host, "client": row.client, **connector(row),
            "behind": behind(connector(row)["connector_version"], release()["version"]),
            "open": running.get((row.membership_id, row.host), []), "last_seen": row.last_seen.isoformat()}

    return {**page(latest, query, "connectors", record), "release": release()}


def page(rows, query, name, record):
    result = list(rows[query.offset:query.offset + query.limit + 1])
    return {name: [record(r) for r in result[:query.limit]],
            "next_offset": query.offset + query.limit if len(result) > query.limit else None}


def resource_record(row):
    return {"resource_id": str(row.id), "key": row.key, "kind": row.kind, "name": row.name,
            "host": row.host, "project_id": str(row.project_id) if row.project_id else None, "aliases": row.aliases}


@transaction.atomic
def register_resource(actor, request):
    actor.require("directory:write", admin=True)
    lock(f"tc-resources:{actor.team_id}")
    if request.kind == "checkout" and (not request.host or not request.project_id or not request.aliases):
        raise AccessError("Checkouts require a host, project, and canonical path aliases", 400)
    if request.project_id and not Resource.objects.filter(team_id=actor.team_id, pk=request.project_id, kind="project").exists():
        raise AccessError("Project not found", 404)
    rows = Resource.objects.filter(team_id=actor.team_id)
    existing = rows.filter(key=request.key).first()
    if existing:
        if {k: resource_record(existing)[k] for k in type(request).model_fields} != request.model_dump(mode="json"):
            raise AccessError("Resource key already has a different definition", 409)
        return resource_record(existing)
    if request.aliases and any(set(r.aliases) & set(request.aliases) for r in rows.filter(host=request.host)):
        raise AccessError("Path alias already belongs to a resource on this host", 409)
    return resource_record(Resource.objects.create(team_id=actor.team_id, **request.model_dump()))


def list_resources(actor, query):
    actor.require("directory:read")
    return page(Resource.objects.filter(team_id=actor.team_id).order_by("key"), query, "resources", resource_record)


def group_record(row):
    return {"group_id": str(row.id), "key": row.key, "name": row.name}


@transaction.atomic
def register_group(actor, request):
    actor.require("directory:write", admin=True)
    lock(f"tc-groups:{actor.team_id}:{request.key}")
    row, _ = Group.objects.get_or_create(team_id=actor.team_id, key=request.key, defaults={"name": request.name})
    if row.name != request.name:
        raise AccessError("Group key already has a different definition", 409)
    return group_record(row)


def list_groups(actor, query):
    actor.require("directory:read")
    return page(Group.objects.filter(team_id=actor.team_id).order_by("key"), query, "groups", group_record)


@transaction.atomic
def subscribe(actor, request):
    actor.require("sessions:write")
    row = own_session(actor, request.session_id)
    Session.objects.select_for_update().get(pk=row.id)
    if request.group_id and not Group.objects.filter(pk=request.group_id, team_id=actor.team_id).exists():
        raise AccessError("Group not found", 404)
    Subscription.objects.update_or_create(session=row, group_id=request.group_id, topic=request.topic or "",
                                          defaults={"active": request.active})
    return request.model_dump(mode="json")
