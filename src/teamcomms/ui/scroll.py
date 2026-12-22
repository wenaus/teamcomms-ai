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


def page(*, feed, assets, title, home=None, head_html='', navigation_html='', clients=None):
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


def window(rows, params, *, timestamp=None, additional=None):
    """Page by source ID, or (turn time, ID). Never seek via an unfiltered row."""
    if bounds := time_bounds(params):
        low, high = bounds
        if not timestamp:
            low, high = (datetime.fromtimestamp(t, tz.utc) for t in bounds)
        field = timestamp or 'occurred_at'
        match = Q(**{field + '__gte': low, field + '__lt': high})
        rows = rows.filter(match)
        if additional is not None:
            additional = additional.filter(match)
    cursors = [(k, params[k]) for k in ('before', 'after', 'turn') if params.get(k)]
    if len(cursors) > 1:
        raise ValueError('Choose a single cursor')
    direction, cursor = cursors[0] if cursors else ('', '')
    fields = [timestamp, 'pk'] if timestamp else ['pk']
    desc = ['-' + f for f in fields]

    def fetch(qs, op, limit):
        if cursor:
            bound = Q(**{'pk__' + op: pivot.pk})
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
        pivot = rows.filter(pk=cursor).first()
        if pivot is None and additional is not None:
            pivot = additional.filter(pk=cursor).first()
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


def team_feed(actor, params):
    from uuid import UUID
    from teamcomms.dialog.operations import visible_events

    actor.require('dialog:read')
    sessions, q = filters(params)
    base = visible_events(actor)
    rows = base.select_related('session')
    if sessions:
        rows = rows.filter(session_id__in=[UUID(s) for s in sessions])
    if q:
        rows = rows.filter(content__icontains=q)
        if since := search_since(params):
            rows = rows.filter(occurred_at__gte=since)
    batch, before, after = window(rows, params)
    # Recency follows visible dialog across the session, even in search and history.
    recent = base.order_by('-id').values('session_id')[:240]
    included = {row.session_id for row in batch} | {UUID(s) for s in sessions}
    activity = base.filter(Q(session_id__in=recent) | Q(session_id__in=included)).order_by().values_list(
        'session_id', 'session__name', 'session__host').annotate(latest=Max('occurred_at'))
    choices = {str(sid): {'name': name, 'host': host, 'latest': latest.timestamp()}
               for sid, name, host, latest in activity}
    turns = []
    for row in batch:
        sid = str(row.session_id)
        turns.append(dict(id=str(row.pk), time=row.occurred_at.timestamp(), session=sid,
                          ai_peer=row.role == 'peer' and row.attribution.get('kind') == 'ai',
                          role=row.role, phase=row.phase, speaker=row.attribution.get('name') or row.role,
                          text=row.content, client=row.session.client))
    return dict(turns=render_turns(turns, params), sessions=choices, before=before, after=after)
