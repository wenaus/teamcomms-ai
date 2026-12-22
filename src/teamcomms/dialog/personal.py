"""Private browser data. Never create an Entry or a shared Event for these records."""
from typing import Literal
from uuid import UUID, uuid4, uuid5

from django.conf import settings
from django.db import connections, models, transaction
from django.utils import timezone
from pydantic import Field

from teamcomms.comms.directory import own_session, online, sessions
from teamcomms.comms.schemas import Request
from teamcomms.service.access import AccessError, current_authentication
from teamcomms.service.models import Participant
from .schemas import RecordDialog, SharingQuery
from .sharing import accessible_session

DB = 'tc_personal'


def enabled():
    return DB in settings.DATABASES


class Owned(models.Model):
    team = models.UUIDField()
    owner = models.UUIDField()

    class Meta:
        abstract = True
        app_label = DB

    @classmethod
    def mine(cls, actor):
        return cls.objects.using(DB).filter(team=actor.team_id, owner=actor.participant_id)


class Note(Owned):
    id = models.UUIDField(primary_key=True, default=uuid4)
    revision = models.PositiveIntegerField(default=1)
    title = models.CharField(max_length=240)
    content = models.TextField()
    modified = models.DateTimeField(auto_now=True)

    class Meta:
        app_label = DB
        indexes = [models.Index(fields=['team', 'owner', '-modified'])]


class Recording(Owned):
    session = models.UUIDField(primary_key=True)
    revision = models.PositiveIntegerField(default=0)
    since = models.DateTimeField(null=True)

    class Meta:
        app_label = DB


class Turn(Owned):
    id = models.UUIDField(primary_key=True, default=uuid4)
    session = models.UUIDField()
    source = models.CharField(max_length=240)
    stamp = models.DateTimeField(auto_now_add=True)
    occurred = models.DateTimeField()
    role = models.CharField(max_length=16)
    phase = models.CharField(max_length=16)
    content = models.TextField()

    class Meta:
        app_label = DB
        unique_together = [('team', 'owner', 'session', 'source')]
        indexes = [models.Index(fields=['team', 'owner', 'stamp'])]


def initialize():
    """Create only missing tables on the separate local database."""
    connection = connections[DB]
    if connection.vendor != 'sqlite' or connection.settings_dict['NAME'] == settings.DATABASES['default']['NAME']:
        raise RuntimeError('Expected a separate personal SQLite database')
    present = connection.introspection.table_names()
    with connection.schema_editor() as schema:
        for model in (Note, Recording, Turn):
            if model._meta.db_table not in present:
                schema.create_model(model)


def interactive(actor):
    auth = current_authentication.get(None)
    return bool(enabled() and auth and auth.human_interactive and auth.actor == actor)


def browser(actor):
    if not interactive(actor) or not Participant.objects.filter(pk=actor.participant_id, kind='human').exists():
        raise AccessError('Open this page in your signed-in human account')


class NoteQuery(Request):
    id: UUID | None = None
    offset: int = Field(ge=0, default=0)
    q: str = Field(max_length=240, default='')


class NoteChange(Request):
    action: Literal['create', 'edit', 'delete']
    id: UUID
    revision: int = Field(default=0, ge=0)
    title: str = Field(default='', max_length=240)
    content: str = Field(default='', max_length=40000)


def note_record(note, full=False):
    data = dict(id=str(note.pk), title=note.title, revision=note.revision, modified=note.modified.isoformat())
    if full:
        data['content'] = note.content
    return data


def notes(actor, query):
    browser(actor)
    rows = Note.mine(actor)
    if query.id:
        item = rows.filter(pk=query.id).first()
        if not item:
            raise AccessError('Note unavailable', 404)
        from teamcomms.ui.rendering import render_body
        return {**note_record(item, True), 'html': render_body(item.content)}
    if query.q:
        rows = rows.filter(models.Q(title__icontains=query.q) | models.Q(content__icontains=query.q))
    page = list(rows.defer('content').order_by('-modified', 'pk')[query.offset:query.offset + 51])
    return dict(items=[note_record(n) for n in page[:50]],
                next_offset=query.offset + 50 if len(page) > 50 else None)


def change_note(actor, request):
    browser(actor)
    with transaction.atomic(using=DB):
        key = uuid5(actor.participant_id, str(request.id)) if request.action == 'create' else request.id
        note = Note.mine(actor).filter(pk=key).first()
        if request.action == 'create':
            if note:
                if note.title == request.title and note.content == request.content:
                    return note_record(note)
                raise AccessError('This note already exists', 409)
            # A client request ID is scoped to its owner, independent of other boards.
            note = Note(pk=key, team=actor.team_id, owner=actor.participant_id)
        else:
            if not note:
                raise AccessError('Note unavailable', 404)
            if note.revision != request.revision:
                raise AccessError('This note changed. Reload before making another change.', 409)
            if request.action == 'delete':
                note.delete(using=DB)
                return {'deleted': True}
            note.revision += 1
        if not request.content.strip() or not request.title.strip():
            raise AccessError('A note needs a title and content', 400)
        note.title, note.content = request.title, request.content
        note.save(using=DB, force_insert=request.action == 'create')
        return note_record(note)


class Preference(SharingQuery):
    revision: int = Field(ge=0)
    record: bool


class Incoming(RecordDialog):
    grant: int = Field(gt=0)
    role: Literal['human', 'assistant']


def owner_of(session):
    person = session.membership.participant
    return person.operator_id if person.kind == 'ai' else person.pk if person.kind == 'human' else None


def policy(actor, request):
    actor.require('dialog:read')
    session = accessible_session(actor, request.session_id)
    row = Recording.objects.using(DB).filter(team=actor.team_id, owner=owner_of(session), session=session.pk).first()
    # Older clients must see neither a shared grant nor an assistant start time.
    return dict(mode='personal', session_id=str(session.id), session_name=session.name,
                revision=row.revision if row else 0, private_since=row.since.isoformat() if row and row.since else None,
                human_choice='private', human_since=None, assistant_since=None, notice_at=None,
                notice_version=1, notice='Private recording requires your signed-in choice. No team sharing.',
                choice_path='/dialog/sharing/' + str(session.id))


def choices(actor):
    browser(actor)
    actor.require('dialog:read')
    owned = sessions(actor).filter(models.Q(membership__participant_id=actor.participant_id) |
                                  models.Q(membership__participant__operator_id=actor.participant_id))
    current = set(online(owned).values_list('id', flat=True))
    states = {r.session: r for r in Recording.mine(actor).filter(since__isnull=False)}
    return {'sessions': [dict(id=str(s.id), name=s.name, host=s.host, client=s.client,
                              online=s.id in current, recording=s.id in states)
                         for s in owned.filter(id__in=current | set(states)).order_by('-last_seen')]}


def choose(actor, request):
    browser(actor)
    actor.require('dialog:read')
    session = accessible_session(actor, request.session_id)
    if owner_of(session) != actor.participant_id:
        raise AccessError('Session unavailable', 404)
    with transaction.atomic(using=DB):
        row, _ = Recording.objects.using(DB).get_or_create(
            team=actor.team_id, owner=actor.participant_id, session=session.pk)
        if row.revision != request.revision:
            raise AccessError('The recording choice changed. Reload this page.', 409)
        row.revision += 1
        row.since = timezone.now() if request.record else None
        row.save(using=DB)
    return policy(actor, request)


def record(actor, request):
    actor.require('dialog:write')
    session = own_session(actor, request.session_id)
    owner = owner_of(session)
    with transaction.atomic(using=DB):
        grant = Recording.objects.using(DB).filter(team=actor.team_id, owner=owner, session=session.pk,
            revision=request.grant, since__isnull=False, since__lte=request.occurred_at).first()
        if not grant:
            return {'event_id': None, 'recorded': False}
        turn, created = Turn.objects.using(DB).get_or_create(
            team=actor.team_id, owner=owner, session=session.pk, source=request.source_id,
            defaults=dict(occurred=request.occurred_at, content=request.content, role=request.role, phase=request.phase))
        if not created and (turn.content, turn.role, turn.phase, turn.occurred) != (
                request.content, request.role, request.phase, request.occurred_at):
            raise AccessError('Different content for a recorded turn', 409)
        return {'event_id': str(turn.pk), 'created': created}
