"""Read-only dialog scroll. Hosts supply an authorized queryset and row format."""
from datetime import datetime, timedelta, timezone as tz
from html import escape
from pathlib import Path

from django.db.models import Max, Q
from django.utils import timezone

from .rendering import render_body


ROOT = Path(__file__).parent
PAGE_SIZE = 60


def render_turns(turns, params):
    """Use the Entries renderer. Live refresh overlaps turns already in the browser."""
    known = set(params.getlist('known')) if params.get('after') else set()
    for turn in turns:
        if turn.get('revision') or turn['id'] not in known:
            turn['html'] = render_body(turn['text'])
    return turns


def page(*, feed, assets, title, home=None, head_html='', navigation_html='', clients=None,
         heading='Scroll', tools_html=''):
    """Hosts can supply trusted templates for their own head and navigation.

    `clients` is the address of the Clients page, given only for an administrator.
    """
    html = (ROOT / 'scroll.html').read_text()
    brand = f'<a href="{escape(home)}" class="brand">{escape(title)}</a>' if home else ''
    link = (f'<a id="clients" href="{escape(clients)}" target="_blank" rel="noopener" '
            'title="TeamComms client version on each machine">Clients</a>') if clients else ''
    html = html.replace('__CLIENTS__', link)
    for key, value in [('FEED', feed), ('ASSETS', assets), ('TITLE', title)]:
        html = html.replace('__' + key + '__', escape(value, quote=True))
    html = html.replace('__HEADING__', escape(heading)).replace('__TOOLS__', tools_html)
    return html.replace('__BRAND__', brand).replace('__HEAD__', head_html).replace('__NAV__', navigation_html)


def filters(params):
    sessions = params.getlist('session')
    q = params.get('q', '').strip()
    if any(len(s) > 200 for s in sessions):
        raise ValueError('Invalid search or session selection')
    return sessions, q


def search_since(params):
    """Rolling search window in 24-hour days. Zero searches all history."""
    if params.get('start'):
        return None
    value = params.get('days', '1')
    if not value.isdecimal():
        raise ValueError('Days back must be a nonnegative integer')
    days = int(value)
    try:
        return timezone.now() - timedelta(days=days) if days else None
    except OverflowError as exc:
        raise ValueError('Days back is out of range') from exc


def time_bounds(params):
    """Explicit ranges use Unix seconds and an exclusive end."""
    if not params.get('start'):
        return None
    start, end = int(params['start']), int(params.get('until') or 0)
    if not 0 < start < end <= 4102444800:
        raise ValueError('Invalid dialog interval')
    return start, end


def window(rows, params, *, timestamp=None, additional=None, key="pk", private=None):
    """Page by source ID, or (turn time, ID). Never seek via an unfiltered row."""
    sources = [qs for qs in (rows, additional, private) if qs is not None]
    if bounds := time_bounds(params):
        low, high = bounds
        if not timestamp or timestamp == 'stamp':
            low, high = (datetime.fromtimestamp(t, tz.utc) for t in bounds)
        field = timestamp or 'occurred_at'
        match = Q(**{field + '__gte': low, field + '__lt': high})
        sources = [qs.filter(match) for qs in sources]
    cursors = [(k, params[k]) for k in ('before', 'after', 'turn') if params.get(k)]
    if len(cursors) > 1:
        raise ValueError('Choose a single cursor')
    direction, cursor = cursors[0] if cursors else ('', '')
    fields = [timestamp, key] if timestamp else [key]
    desc = ['-' + f for f in fields]

    def fetch(qs, op, limit):
        if cursor:
            bound = Q(**{key + '__' + op: getattr(pivot, key)})
            if timestamp:
                t = getattr(pivot, timestamp)
                bound = Q(**{timestamp + '__' + op: t}) | (Q(**{timestamp: t}) & bound)
                # Give the range scan an explicit start even for timestamp ties.
                qs = qs.filter(**{timestamp + '__' + op + 'e': t})
            qs = qs.filter(bound)
        return list(qs.order_by(*(desc if op == 'lt' else fields))[:limit + 1])

    def side(op, limit):
        batch = [row for qs in sources for row in fetch(qs, op, limit)]
        if len(sources) > 1:
            batch.sort(key=lambda row: tuple(getattr(row, f) for f in fields), reverse=op == 'lt')
        return batch[:limit], len(batch) > limit

    if cursor:
        if len(cursor) > 80:
            raise ValueError('Invalid turn')
        for qs in sources:
            pivot = qs.filter(**{key: cursor}).first()
            if pivot is not None:
                break
        if pivot is None:
            raise ValueError('Turn unavailable in this selection')
    if direction == 'turn':
        older, before = side('lt', PAGE_SIZE // 2)
        newer, after = side('gt', PAGE_SIZE // 2)
        return [*reversed(older), pivot, *newer], before, after
    if direction == 'after':
        newer, after = side('gt', PAGE_SIZE)
        return newer, True, after
    older, before = side('lt', PAGE_SIZE)
    return list(reversed(older)), before, bool(cursor)


def directory_people(actor):
    """The directory identifies operators and online sessions, never inbox access."""
    from teamcomms.comms.directory import online, sessions
    from teamcomms.service.models import Membership

    actor.require('directory:read')
    members = Membership.objects.filter(team_id=actor.team_id, active=True, participant__kind='human')
    people = {pk: dict(id=str(pk), name=name, sessions=[]) for pk, name in
              members.values_list('participant_id', 'participant__name')}
    live = online(sessions(actor)).select_related('membership__participant').order_by('host', 'name')
    for session in live:
        author = session.membership.participant
        owner = author.operator_id if author.kind == 'ai' else author.id
        if owner in people:
            people[owner]['sessions'].append(dict(name=session.name, host=session.host,
                client=session.client, state=session.state, id=str(session.id)))
    return sorted(people.values(), key=lambda p: (not p['sessions'], p['name'].casefold()))


def shared_sources(actor):
    """Use the same access rules and turn links in Dialog and People."""
    from django.db.models import F, TextField, Value
    from django.db.models.functions import Cast, Concat
    from teamcomms.comms.models import Message
    from teamcomms.comms.operations import visible_messages
    from teamcomms.dialog.operations import visible_events

    actor.require('dialog:read')
    # Keep late-arriving recordings after the read cursor. Display their original time.
    base = visible_events(actor).annotate(stamp=F('captured_at'), scroll_id=Cast('pk', TextField()))
    # Keep transcript permalinks. Don't repeat a publication already present in dialog.
    messages = Message.objects.none()
    if 'comms:read' in actor.scopes:
        recorded = base.filter(message_id__isnull=False).values('message_id')
        messages = visible_messages(actor).exclude(pk__in=recorded)
    messages = messages.annotate(stamp=F('created_at'),
        scroll_id=Concat(Value('m-'), Cast('pk', TextField()), output_field=TextField()))
    return base, messages


def people_since(days):
    try:
        if not str(days).isdecimal() or int(days) < 1:
            raise ValueError
        return timezone.now() - timedelta(days=int(days))
    except (ValueError, OverflowError):
        from teamcomms.service.access import AccessError
        raise AccessError("Enter a positive whole number of days within the calendar range", 400) from None


def recent_contributions(people, events, messages, since, *, details=False):
    """Find readable contributions in the chosen People window."""
    by_id = {person['id']: person for person in people}

    def remember(owner, time, turn, via_ai):
        person = by_id.get(str(owner))
        if not person:
            return
        item = dict(latest=time.timestamp(), turn=turn, via_ai=via_ai)
        if person.get('latest', 0) < item['latest']:
            person.update(item)
        if details:
            recent = person.setdefault('recent', [])
            recent.append(item)
            recent.sort(key=lambda row: row['latest'], reverse=True)
            del recent[3:]

    # Use actual attribution for a human turn, not the recorder.
    recent = events.filter(occurred_at__gte=since, role__in=['assistant', 'human'], message_id=None)
    for pk, stamp, role, person, operator, recorder in recent.values_list(
            'id', 'occurred_at', 'role', 'attribution__participant_id',
            'session__membership__participant__operator_id', 'session__membership__participant_id'):
        owner = (operator or recorder) if role == 'assistant' else person
        remember(owner, stamp, str(pk), role == 'assistant')
    # The speaker on a linked publication is its author, not the recording session.
    linked = events.filter(message__isnull=False, occurred_at__gte=since)
    for pk, stamp, author, operator, kind in linked.values_list(
            'id', 'occurred_at', 'message__author_id', 'message__author__operator_id', 'message__author__kind'):
        remember(operator or author, stamp, str(pk), kind == 'ai')
    for key, stamp, author, operator, kind in messages.filter(created_at__gte=since).values_list(
            'scroll_id', 'created_at', 'author_id', 'author__operator_id', 'author__kind'):
        remember(operator or author, stamp, key, kind == 'ai')


def people_overview(actor, days=7):
    """Small readable previews. Never consult the private store or another inbox."""
    from django.db.models.fields.json import KeyTextTransform
    from django.db.models.functions import Substr
    from teamcomms.entries.models import Entry
    from teamcomms.entries.operations import BOARD_TAG

    people = directory_people(actor)
    since = people_since(days)
    if 'dialog:read' in actor.scopes:
        events, messages = shared_sources(actor)
        recent_contributions(people, events, messages, since, details=True)
        items = [item for p in people for item in p.get('recent', ())]
        keys = {item['turn'] for item in items}
        previews = dict(events.filter(pk__in=[k for k in keys if k.isdigit()]).values_list(
            'scroll_id', Substr('content', 1, 241)))
        previews.update(messages.filter(pk__in=[k[2:] for k in keys if k.startswith('m-')]).values_list(
            'scroll_id', Substr(KeyTextTransform('content', 'envelope'), 1, 241)))
        for item in items:
            text = ' '.join((previews.get(item['turn']) or '').split())
            item['preview'] = text[:240].rstrip() + ('…' if len(text) > 240 else '')
    if 'entries:read' in actor.scopes:
        by_id = {p['id']: p for p in people}
        notes = Entry.objects.filter(team_id=actor.team_id, kind__in=['note','document'],
            state__tags__contains=[BOARD_TAG], state__status='active',
            created_at__gte=since).order_by('-created_at')
        for pk, author, operator, title, stamp in notes.values_list(
                'id', 'created_by_id', 'created_by__operator_id', 'state__title', 'created_at'):
            person = by_id.get(str(operator or author))
            if person and len(person.setdefault('posts', [])) < 3:
                person['posts'].append(dict(id=str(pk), title=title, via_ai=bool(operator),
                                            latest=stamp.timestamp()))
    return {'people': people, 'can_read_dialog': 'dialog:read' in actor.scopes}


def team_feed(actor, params):
    from uuid import UUID
    from django.db.models import TextField, Value
    from django.db.models.functions import Cast, Concat
    from teamcomms.comms.models import Message, Delivery
    from teamcomms.comms.directory import sessions as directory_sessions, online
    from teamcomms.dialog import personal

    actor.require('dialog:read')
    sessions, q = filters(params)
    selected = {UUID(s) for s in sessions if s != '_messages'}
    base, messages = shared_sources(actor)
    directory = 'directory:read' in actor.scopes
    cutoff = timezone.now() - timedelta(days=7)
    private = None
    if personal.interactive(actor):
        private = personal.Turn.mine(actor).annotate(scroll_id=Concat(
            Value('p-'), Cast('pk', TextField()), output_field=TextField()))
    candidates = directory_sessions(actor)
    live = set(online(candidates).values_list('pk', flat=True)) if directory else set()
    available = set(live)
    if directory and params.get('period') == 'week':
        available.update(candidates.filter(membership__active=True,
            last_active_at__gte=cutoff).values_list('pk', flat=True))
        available.update(base.filter(occurred_at__gte=cutoff).values_list('session_id', flat=True))
        if private is not None:
            available.update(private.filter(occurred__gte=cutoff).values_list('session', flat=True))
    # One chip per named conversation, even across client restarts. Keep
    # account and host in the key. A prior session UUID still opens its group.
    groups = {}
    by_id = {}
    if directory:
        for entry in candidates.order_by('-last_active_at').values_list('id', 'membership_id', 'host', 'name'):
            sid, *group = entry
            if not group[-1]:
                group.append(sid)
            by_id[sid] = groups.setdefault(tuple(group), [])
            by_id[sid].append(sid)
    keys = {}
    representatives = set()
    for group in groups.values():
        chosen = next((s for s in group if s in selected), None)
        active = next((s for s in group if s in live), None)
        representative = chosen or active or group[0]
        if chosen:
            selected.update(group)
        if any(s in available for s in group):
            representatives.add(representative)
        keys.update(dict.fromkeys(group, representative))
    rows = base.select_related('session')
    mail = messages.select_related('sender_session')
    if sessions:
        rows = rows.filter(session_id__in=selected)
        if private is not None:
            private = private.filter(session__in=selected)
        if '_messages' not in sessions:
            received = Delivery.objects.filter(session_id__in=selected,
                session__membership__participant_id=actor.participant_id).values('message_id')
            mail = mail.filter(Q(sender_session_id__in=selected) | Q(pk__in=received))
    if q:
        rows = rows.filter(content__icontains=q)
        mail = mail.filter(envelope__content__icontains=q)
        if private is not None:
            private = private.filter(content__icontains=q)
        if since := search_since(params):
            rows = rows.filter(occurred_at__gte=since)
            mail = mail.filter(created_at__gte=since)
            if private is not None:
                private = private.filter(occurred__gte=since)
    elif not any(params.get(key) for key in ('turn', 'before', 'after', 'start')) and not sessions:
        # The landing view is recent. Search and direct links still reach historical turns.
        rows = rows.filter(occurred_at__gte=cutoff)
        mail = mail.filter(created_at__gte=cutoff)
        if private is not None:
            private = private.filter(occurred__gte=cutoff)
    batch, before, after = window(rows, params, timestamp='stamp', key='scroll_id',
                                  additional=mail, private=private)
    included = {r.session_id for r in batch if not isinstance(r, (Message, personal.Turn))}
    included.update(r.session for r in batch if isinstance(r, personal.Turn))
    ids = representatives | {keys.get(i, i) for i in included}
    if directory:
        ids.update(keys[i] for i in selected if i in keys)
    members = {member for sid in ids for member in by_id.get(sid, [sid])}
    latest = dict(base.filter(session_id__in=members).values_list('session_id').annotate(last=Max('occurred_at')))
    if private is not None:
        for sid, stamp in private.filter(session__in=members).values_list('session').annotate(last=Max('occurred')):
            latest[sid] = max(latest.get(sid, stamp), stamp)
    choices = {}
    for s in candidates.filter(pk__in=ids).select_related('membership__participant__operator'):
        person = s.membership.participant
        owner = (person.operator or person).name if directory else None
        group = by_id.get(s.id, [s.id])
        choices[str(s.id)] = dict(name=s.name, host=s.host, owner=owner, client=s.client,
            online=any(i in live for i in group), listed=s.id in representatives,
            latest=max((latest[i].timestamp() for i in group if i in latest), default=0))
    last_message = messages.aggregate(last=Max('created_at'))['last']
    if last_message and (last_message >= cutoff or '_messages' in sessions or any(isinstance(r, Message) for r in batch)):
        choices['_messages'] = dict(name='Messages', latest=last_message.timestamp(), listed=True)
    turns = []
    for row in batch:
        if isinstance(row, personal.Turn):
            sid = str(keys.get(row.session, row.session))
            info = choices.get(sid, {})
            turns.append(dict(id=row.scroll_id, time=row.occurred.timestamp(), session=sid,
                role=row.role, phase=row.phase, source='Private', private=True, ai_peer=False,
                speaker='You' if row.role == 'human' else info.get('client', 'Assistant'),
                client=info.get('client', ''), text=row.content))
        elif isinstance(row, Message):
            turns.append(dict(id=row.scroll_id, time=row.created_at.timestamp(), session='_messages',
                ai_peer=row.author_snapshot.get('kind') == 'ai', role='peer', phase='',
                speaker=row.author_snapshot['name'], source=row.author_snapshot.get('session_name'),
                topic=row.envelope.get('topic'), text=row.envelope['content'],
                client=row.sender_session.client if row.sender_session else ''))
        else:
            turns.append(dict(id=str(row.pk), time=row.occurred_at.timestamp(), session=str(keys.get(row.session_id, row.session_id)),
                ai_peer=row.role == 'peer' and row.attribution.get('kind') == 'ai',
                role=row.role, phase=row.phase, speaker=row.attribution.get('name') or row.role,
                text=row.content, client=row.session.client))
    result = dict(turns=render_turns(turns, params), sessions=choices, before=before, after=after)
    if directory:
        people = directory_people(actor)
        recent_contributions(people, base, messages, people_since(params.get('people_days', '7')))
        result['people'] = people
    return result
