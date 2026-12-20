"""Read-only dialog scroll. Hosts supply an authorized queryset and row format."""
from datetime import timedelta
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


def page(*, feed, assets, title, home=None, head_html='', navigation_html=''):
    """Hosts can supply trusted templates for their own head and navigation."""
    html = (ROOT / 'scroll.html').read_text()
    brand = f'<a href="{escape(home)}" class="brand">{escape(title)}</a>' if home else ''
    for key, value in [('FEED', feed), ('ASSETS', assets), ('TITLE', title)]:
        html = html.replace('__' + key + '__', escape(value, quote=True))
    return html.replace('__BRAND__', brand).replace('__HEAD__', head_html).replace('__NAV__', navigation_html)


def filters(params):
    sessions = params.getlist('session')
    q = params.get('q', '').strip()
    if len(q) > 240 or len(sessions) > 30 or any(len(s) > 200 for s in sessions):
        raise ValueError('Invalid search or session selection')
    return sessions, q


def search_since(params):
    """Rolling search window in 24-hour days. Zero searches all history."""
    value = params.get('days', '1')
    if not value.isdecimal():
        raise ValueError('Days back must be a nonnegative integer')
    days = int(value)
    try:
        return timezone.now() - timedelta(days=days) if days else None
    except OverflowError as exc:
        raise ValueError('Days back is out of range') from exc


def window(rows, params, *, timestamp=None, additional=None, key="pk"):
    """Page by source ID, or (turn time, ID). Never seek via an unfiltered row."""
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
        batch = fetch(rows, op, limit)
        if additional is not None:
            # Disjoint sources can use different partial indexes. Merge only
            # the requested page from each, with the same cursor and tie break.
            batch.extend(fetch(additional, op, limit))
            batch.sort(key=lambda row: tuple(getattr(row, f) for f in fields), reverse=op == 'lt')
        return batch[:limit], len(batch) > limit

    if cursor:
        if len(cursor) > 80:
            raise ValueError('Invalid turn')
        pivot = rows.filter(**{key: cursor}).first()
        if pivot is None and additional is not None:
            pivot = additional.filter(**{key: cursor}).first()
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


def recent_contributions(people, events, messages):
    """Link each directory member to their last readable contribution this week."""
    since = timezone.now() - timedelta(days=7)
    by_id = {person['id']: person for person in people}

    def remember(owner, time, turn, via_ai):
        person = by_id.get(str(owner))
        if person and person.get('latest', 0) < time.timestamp():
            person.update(latest=time.timestamp(), turn=turn, via_ai=via_ai)

    # Use actual attribution for a human turn, not the recorder.
    recent = events.filter(occurred_at__gte=since, role__in=['assistant', 'human'])
    for pk, stamp, role, person, operator, recorder in recent.values_list(
            'id', 'occurred_at', 'role', 'attribution__participant_id',
            'session__membership__participant__operator_id', 'session__membership__participant_id'):
        owner = (operator or recorder) if role == 'assistant' else person
        remember(owner, stamp, str(pk), role == 'assistant')
    for key, stamp, author, operator, kind in messages.filter(created_at__gte=since).values_list(
            'scroll_id', 'created_at', 'author_id', 'author__operator_id', 'author__kind'):
        remember(operator or author, stamp, key, kind == 'ai')


def team_feed(actor, params):
    from uuid import UUID
    from django.db.models import F, TextField, Value
    from django.db.models.functions import Cast, Concat
    from teamcomms.comms.models import Message
    from teamcomms.comms.operations import visible_messages
    from teamcomms.dialog.operations import visible_events

    actor.require('dialog:read')
    sessions, q = filters(params)
    selected = {UUID(s) for s in sessions if s != '_messages'}
    # Keep late-arriving recordings after the read cursor. Display their original time.
    base = visible_events(actor).annotate(stamp=F('captured_at'), scroll_id=Cast('pk', TextField()))
    # Keep transcript permalinks. Don't repeat a publication already present in dialog.
    messages = Message.objects.none()
    if 'comms:read' in actor.scopes:
        recorded = base.filter(message_id__isnull=False).values('message_id')
        messages = visible_messages(actor).exclude(pk__in=recorded)
    messages = messages.annotate(stamp=F('created_at'),
        scroll_id=Concat(Value('m-'), Cast('pk', TextField()), output_field=TextField()))
    rows = base.select_related('session')
    mail = messages.select_related('sender_session')
    if sessions:
        rows = rows.filter(session_id__in=selected)
        if '_messages' not in sessions:
            mail = mail.none()
    if q:
        rows = rows.filter(content__icontains=q)
        mail = mail.filter(envelope__content__icontains=q)
        if since := search_since(params):
            rows = rows.filter(occurred_at__gte=since)
            mail = mail.filter(created_at__gte=since)
    batch, before, after = window(rows, params, timestamp='stamp', key='scroll_id', additional=mail)
    recent = base.order_by('-occurred_at').values('session_id')[:240]
    included = {r.session_id for r in batch if not isinstance(r, Message)} | selected
    activity = base.filter(Q(session_id__in=recent) | Q(session_id__in=included)).order_by()
    directory = 'directory:read' in actor.scopes
    fields = ['session_id', 'session__name', 'session__host', 'session__client']
    operator = 'session__membership__participant__operator__name'
    participant = 'session__membership__participant__name'
    if directory:
        fields += [operator, participant]
    choices = {}
    for item in activity.values(*fields).annotate(latest=Max('occurred_at')):
        owner = item.get(operator) or item.get(participant)
        choices[str(item['session_id'])] = dict(name=item['session__name'], host=item['session__host'],
            owner=owner, client=item['session__client'], latest=item['latest'].timestamp())
    last_message = messages.aggregate(last=Max('created_at'))['last']
    if last_message:
        choices['_messages'] = dict(name='Messages', latest=last_message.timestamp())
    turns = []
    for row in batch:
        if isinstance(row, Message):
            turns.append(dict(id=row.scroll_id, time=row.created_at.timestamp(), session='_messages',
                ai_peer=row.author_snapshot.get('kind') == 'ai', role='peer', phase='',
                speaker=row.author_snapshot['name'], source=row.author_snapshot.get('session_name'),
                topic=row.envelope.get('topic'), text=row.envelope['content'],
                client=row.sender_session.client if row.sender_session else ''))
        else:
            turns.append(dict(id=str(row.pk), time=row.occurred_at.timestamp(), session=str(row.session_id),
                ai_peer=row.role == 'peer' and row.attribution.get('kind') == 'ai',
                role=row.role, phase=row.phase, speaker=row.attribution.get('name') or row.role,
                text=row.content, client=row.session.client))
    result = dict(turns=render_turns(turns, params), sessions=choices, before=before, after=after)
    if directory:
        people = directory_people(actor)
        recent_contributions(people, base, messages)
        result['people'] = people
    return result
