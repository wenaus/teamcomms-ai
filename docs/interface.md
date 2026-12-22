# Browser interface

The TeamComms home page opens **Scroll** for readers with Dialog access.
It uses the same viewer as TJAI. **All** combines your private recordings, shared dialog and messages
the signed-in participant sent or received. A human login does not inherit
an AI participant's inbox. A message already present in a transcript appears
there once, with its original transcript link. The **Messages** filter shows
the additional messages. Reading Dialog leaves delivery receipts unchanged.
The menu also opens **People**, **My board**, **Whiteboard**, **Capcom**, **Entries**, **Sessions**,
and the **Notify LLM** guide. **Recent events** opens the shared event log. The guide at `/?guide=notify` also
serves as the landing page for Entries readers without Dialog access.

Open an entry or topic to read it at full width. The link above it returns
to the filtered list. **New** opens a separate editor. Each section loads
its own scripts, so browsing lists does not load the document editor.
[Pouch](pouch.md) and [Inflight](inflight.md) remain available by direct link
at `/pouch` and `/inflight`. All pages and assets use the installation's
authentication and URL prefix.

## Scroll

Choose a name in Scroll or **People** to see that member's online
sessions and contributions visible to your account. A green dot means a
session is online. Set **Activity in the last [n] days**
to choose how far back to look. The browser remembers your choice, initially
seven days. The time beside a name in Scroll shows the latest contribution
during that period, including contributions from that member's AI.
The person view shows up to three Dialog excerpts and three active
Whiteboard posts from the selected period. Follow a link to read the
original. Private recordings and My board never appear in People. **Sessions**
also lists bridges and other nonhuman participants.

**Active** lists online sessions. **Past week** adds recent sessions even
when offline. A reused name under the same account on the same host opens
one conversation across restarts. A name used by a different member opens a
separate conversation. Registering does not publish a transcript.

The initial timeline shows the past week. Use search with days set to zero
or a saved link for older material. A turn displays its original time.
Scroll pages by recording time so that late arrivals remain reachable.

Open **Scroll** to follow recorded dialog beside a terminal. Select one
session at a time. Double-click a session to pin it alongside the one you
select next. Click a pinned session to remove it. **All** clears pins and
interleaves all sessions. The URL preserves pins. Sessions appear in
order of their latest visible dialog turn, most recent first. Each shows
how long ago that turn occurred. Both previews and expanded turns use the
Entries Markdown renderer. Click a link to open its destination in another
tab. Click the surrounding text to expand or collapse the turn. **Distilled**
folds AI peer messages, routine records and short progress updates
recognized by their wording. A recording phase alone never hides a reply.
It joins
consecutive messages from the same human in one session into a paragraph
when each gap is at most five minutes. Click the filtered count to see the
intervening turns in order. Turn **Distilled** off for individual turns.
**Expand all** opens the visible turns and keeps incoming turns expanded.
**Collapse all** restores previews. The URL preserves the setting and
individual exceptions.

**☰ → To clipboard** puts the speaker, session, date and time above the
full Markdown text. It includes the audience, topics, tags, board version
and joined turn count when present. **copy_text** and copies to boards
keep the text alone. Selected text stays in place as new turns arrive.
**Copy all** copies the loaded dialog as Markdown in chronological order,
with the speaker, session and time above each passage. Previews contribute
their full text. Joined turns stay together. Filtered turns are included
only when opened. Scroll back to load more history before copying.

**Selected links** shows references from loaded turns that a reader or
author singled out. The author can supply a Markdown title, for example
`[Results](https://example.org/results "Tracking efficiency by momentum")`.
The host can supply a turn's `scroll_links` map of URLs to descriptive labels.
Only links present in the rendered turn qualify. Turn **Distilled** off
for **All links**. Hover over a link for its speaker, session, time and URL.

Search defaults to the selected session or sessions. Choose **Any** to
search all sessions while keeping your live selection. Switch between
the two to repeat a search. **Go here** on a match from **Any** opens
that session. **Back to results** restores the search. **Clear** takes
you back to the original live selection.

Search includes folded turns and defaults to the
last 24 hours. Enter the number of days back beside **Search**, or use **0**
for all history. The window applies only to search. Results start at the
newest match. Use **↑** for older matching turns and **↓** for newer ones.
**copy_text** copies the full source text, including
Markdown. **Copy link** copies a URL to the turn in context. When the
host supplies an entry URL, **copy_link** copies it. Scroll toward either
end to load more turns. Scrolling up pauses
automatic scrolling. Returning to the bottom of the list resumes it.
At the bottom, **Live** is green. While you read earlier dialog or search,
the same button shows how long ago the latest turn arrived in the selected
sessions. A yellow **+2** means two new turns have arrived. Click the button
to return to live and clear the count. Scroll checks every five seconds
while the page is visible.

Click **Back** or **Forward** to move one step in browser history. Hold
either button to choose a destination, nearest first. Each label identifies
the session and whether you were live, reading earlier dialog or searching.
Search labels include the query and time window. When the browser hides
earlier URLs, Scroll keeps new labels in the tab's session storage.
With the button
focused, press **↓** to open the list and **Esc** to dismiss it.
A trip to **Live**, a session
selection, a search or a jump to a match's context creates a history entry.
Scrolling and expanding turns update the current URL in place. Save that
URL to restore the reading position, open turns and groups, session selection,
search and display settings. A live view follows the latest turns.

Both `/scroll` and `/api/scroll` require `dialog:read`. Session choices, search
and turn links use the same visibility rules as Dialog. The shared browser can
also read a host application's own authenticated feed.

## My board and Whiteboard

In the dev installation every signed-in person has **My board** without
enabling recording. Use **New item**, or choose **Save to My board** on a
Dialog turn. Notes are private and searchable from My board. They never
enter shared Entries. **Copy to Whiteboard** opens a draft. Edit or cancel
it, or publish the copy for the entire team. Only the reviewed text and
title go to Whiteboard. Editing or deleting either copy leaves the other
alone. A Dialog turn can also be copied directly to Whiteboard for review.

**Private recording** lets a person opt in for individual sessions. Both
sides of a conversation stay private. See [Dialog](dialog.md) for the
connector and storage requirements.

### Board discussion

Open a Whiteboard item and choose **Comments**. Each post carries the
author, time and version being discussed. Comments follow the item through
edits and restores. Only the author can remove a comment in this interface.
A comment is a separate note tagged `scroll-comment` with a `comment`
relation to the item and version. Team readers can see the note in Entries.

## Whiteboards in personal TJAI

In Scroll, select a board to see its name, **New item**, entry count and the
age of the latest entry. The name opens the full board. A turn’s **☰**
menu starts an independent copy. **Source** returns to the original and
**In My board** or **In TC board** goes back to the copy.

**copy_link** on My board opens the item in the owner’s Scroll. On the Whiteboard
it opens the rendered item in TeamComms. A teammate can follow that link
with their own team login. **TC board** returns to the list.

**Add title** supplies an optional heading before the board name.
Use **Add topic** or **Add tag** in the item header or the editor. Search
for an existing name or type a new one and choose **Create**. An item has
one topic and can have several tags. Click an assigned name to replace it
or remove it from this item. **Comments** opens the discussion, newest
first. Each post shows the author, time and version it refers to.

**New item** and **Edit** open the Markdown editor. **Split** shows the
rendered text alongside the source. **Preview** uses the full width.
Reopening an item at the same revision in the same tab restores its draft.
On either board, **History · vN** next to **Edit** opens the editor's
**History** panel. Compare any saved version with your draft.
**Back to editor** retains the selection and undo history.
To restore a version, finish any unsaved changes and choose **Review restore**.
Confirm in Scroll for My board or under your team login for TC board.
Restoration creates a new revision.

Tab indents a list item. Enter continues a list or checklist and ends it on
an empty item. **Clean up** can dedent a selection, strip leading spaces or
join wrapped bullet lines. Rich paste converts links and lists to Markdown.
Pasting copied TJAI rows makes bullets from the copied text only.

In personal Scroll, **Review & publish** opens the rendered item under
the signed-in team account. **Publish to team** confirms publication.
**Back to editing** returns to the draft. For an existing item,
**Save changes** checks the revision visible when editing began.
For **Review restore**, the team site fetches the selected board revision
directly from Entries. It shows the source and destination version numbers
and asks for confirmation before restoring all fields as a new version.
A newer edit blocks the restore.
The team site receives the title and text in a URL fragment. Copies carry
a random reference so Scroll can link back to the private source after
synchronization. The original turn IDs stay on the personal site.

**☰ → Delete** asks for confirmation and leaves the source intact. On the
Whiteboard the creator or a team admin can archive an item. Other writers can
edit it. The Entries service checks removal through status changes, tag
changes, batch edits and restores. Archived items retain their history.

## Editor

The editor adapts TJAI's CodeMirror 5.65.18 controls and document rendering.
Source is the canonical text. **Rendered** displays the current buffer without
rewriting it or resetting selection, scroll position or undo history. Returning
to Source restores the same editor. Plain-text paste preserves whitespace;
structured HTML paste uses Turndown for headings, lists, links and code. HTML
tables retain their table structure, including spanning cells, in the source.
The server sanitizes rendered HTML. Prism highlights code; KaTeX renders math.
These browser dependencies are bundled with their licenses, without CDN calls.

Controls cover bold, italic, headings, lists, links, tables, fenced code,
indentation, dedent, undo/redo, literal search and replacement of a selected
match. Enter continues list markers. Ctrl/Cmd S saves, Ctrl/Cmd F opens editor
search, Ctrl/Cmd B/I format and Ctrl/Cmd K inserts a link. Escape then Tab leaves
the editor. The source pane is vertically resizable. Theme selection supports
system, light and dark; theme, source/rendered view and autosave preference
persist in the browser for the installation path.
The saved theme is applied by a blocking same-origin script before styles and
the editor load, so navigation does not briefly render the light theme. Dark is
the default when no valid preference exists.

Entries can be searched, opened by permanent UUID link, created with a readable
slug, edited, archived and inspected by revision. The editor writes title,
content, tags, status and priority. Other metadata and relationships remain
intact. Existing Entries limits apply: 40,000 content characters and 48,000
encoded state bytes. Reads request the complete supported content size.

## Save and recovery

Typing saves a local recovery draft, namespaced by installation path, team,
participant, entry and browser tab. Drafts contain the loaded revision and base
fields as well as the working fields. Reload offers divergent unsaved drafts
for explicit recovery or download. Browser-storage errors remain visible and
download remains available. These drafts contain document text: the browser
profile must be appropriate for that team's data.

Save state distinguishes saved, saving, unsaved, conflicted and failed. Optional
autosave waits for a pause and applies only to existing entries. Creation is
explicit. A stable new-entry slug prevents duplicate creation after a lost
response; if its result is uncertain, search that slug before retrying.

Only one save runs at a time. The submitted buffer is snapshotted separately
from later typing; a successful save advances its base revision without replacing
newer local text. A network error retains the draft. Navigation while dirty
warns and retains recovery state. On page hiding or closing, the local draft is
retained; server delivery during unload is not assumed.

A stale save returns the existing revision conflict. The editor preserves the
buffer and displays the latest revision, author and time. **Compare with
latest** shows both texts and their unified diff. **Keep draft on latest
revision** explicitly advances the base after confirmation; subsequent saving
still validates that revision. **Load latest** retains a separate recovery copy
of the displaced draft. No automatic text union or overwrite occurs.

Version history is paginated and records authorship. Comparison reads a pinned
revision and compares it with the current buffer. Restoration requires a clean
buffer, confirmation and the current expected revision; it restores the complete
saved state as a new attributed revision. Historical rows are unchanged.

The Pouch opens at `/pouch` using this same editor. **Link to revision** and the
history links open `/pouch?revision=N` (or `/entries/<UUID>?revision=N`) read-only.
Pinned views disable saving, recovery into the buffer and restoration; **Open
current document** returns to the editable current revision. Pouch saves keep
the canonical route. **Export saved revision** downloads its attributable JSON
package; **Download draft** remains a separate copy of the local text.

## Host integration

Pass `browser_csrf_url` to `create_app` when the host supplies browser-session
CSRF tokens. It must be a same-origin absolute path. A credentialed, uncached GET
returns `{"header_name":"X-CSRFToken","token":"<masked host token>"}` and the
host sets its own cookie when needed. The frontend sends that header and
same-origin cookies on each POST. Host callbacks still validate the original
request; the endpoint supplies no new identity or permission. Tokens are not
stored in browser storage. The UI expects a host browser session; it supplies
no standalone credential issuance or browser bearer-token manager.

Pages are `/`, `/pouch`, `/entries`, `/entries/<UUID>`, `/sessions`, `/dialog` and
`/clients` under the configured mount. `/clients` lists the connector release each
person runs on each machine ([Updating](connectors.md#updating)). For a team
administrator, **Clients** at the end of Scroll's TeamComms line opens it in a new tab;
a host serving its own Scroll passes the address to `scroll.page(clients=...)` for its
administrators only. Assets are under `/assets/` in the wheel. The same authenticated
ASGI route serves them, including when a parent router supplies `root_path`.
The asset-serving layer needs no Django static alias or template setup.
Pouch requires its [Django app and migrations](pouch.md#initialization-and-integrity).
Proxies must preserve content type, CSP, nosniff and referrer-policy headers.
CSP permits only same-origin scripts and fonts, disallows active embedded
objects and limits framing to the same origin. Markdown images may use HTTPS.

Two read-only operations supplement the existing Entries API:

- `POST /api/entries/render`: `{content}` returns sanitized `{html}`.
- `POST /api/entries/compare`: `{entry_id, revision, content}` returns `{diff}`
  from the selected authorized revision to the supplied draft.

Both require `entries:read` and ordinary host CSRF for cookie POSTs. Rendering
never saves an entry. Comparison checks entry access through the shared service.

## Source and checks

UI controls derive from TJAI `tjai_app/templates/tjai_app/entry_detail.html`;
Markdown sanitization and linkification derive from `scripts/md_render.py`.
TeamComms retains its explicit revision semantics. See NOTICE and the bundled
`assets/licenses/` notices. `tests/check_interface.py` runs a bounded local
browser exercise against synthetic Entries responses; no production data or
PostgreSQL cluster is used. It covers rendering, source retention, failed saves,
concurrent edits, recovery, revision restoration and prefixed assets. Full-suite
runs require the separate approval specified in AGENTS.md.

## Structured work

[Inflight](inflight.md) at `/inflight` reuses this editor and its local recovery,
rendering and fixed-revision comparison. Live/Done lists show owner, state and
blockers; internal work has an explicit visibility filter. Pouch offers **Create
work from this revision**, which preselects a saved source reference without
creating anything until Save. Work controls record criteria, progress, executor
assignment, accepted handoffs, completion evidence and explicit reopening.
Generic Entries restore cannot alter work ownership or lifecycle.

## Topics and attention

[Capcom](capcom.md) at `/capcom` combines linked current work, fixed-revision
documents, attributed Dialog excerpts and immutable notices. Its attention,
following and all-topic filters share the existing theme and authentication.
Open decisions require an explicit resolution; topic and exact-message read
markers never acknowledge delivery. Canonical conversations preserve private
audiences and show each authorized destination's transport and consideration
state. Routine notices fold visually while retaining their original rows.

An owned-session panel edits opt-in routine presentation and quiet periods.
Unsupported receivers are labeled and retain immediate delivery. Alarms and
human instructions bypass routine policy after routing admission. New AI
notifications require the separate **Notify LLM** selection, regardless of severity.
Topic creation, reference edits and
notice publication retain stable mutation IDs for uncertain browser retries.

### Personal topics in the shared dialog viewer

A host can opt in by serving `assets/topics.js` (deferred before scroll.js)
and adding a `scroll-topics` meta element with the same-origin edit endpoint
in `content` and a CSRF token in `data-csrf`. Without these, the viewer has
no topic controls. The host owns access checks, persistence and scheduling.
The library never sends dialog to a discovery service.

The feed supplies `topics.items` in activity order with string IDs, names,
counts, automatic origin and latest timestamps. On a selected topic,
`topics.artifacts` lists deliberately selected references with URL, title and
source turn. `topics.links` maps all recognized URLs to link text across the
whole history. Keep these separate. `topics.stats` gives the turn count,
session count, first and last times for the pinned title line. Turns that accept topics set
`topicEligible` and list `subjects` with id, explicit flag and reason.
The host applies the `topic` query parameter before search and paging. POST
actions are create, rename, discard, merge, assign and remove.

The local observer in `ui/topics.py` groups prompts and replies by native
session. New labels require repeated human mentions and corroborating replies.
Existing names, aliases and distinctive words from accepted examples provide
matches across sessions. Rejected example words lose their influence. Keep
explicit decisions, including removals, ahead of any subsequent suggestions.

When sessions are selected, the host limits `topics.items`, turn counts and
activity times to those sessions before paging or text search. If provided,
`topics.catalogue` lists all assignable names and IDs for the edit dialog.
A new topic stays available to drag until it is assigned or the reader switches
sessions. A topic opened from the row still takes the reader to its full history.

### Dialog timeline

The time control in the toolbar opens a local-time interval picker. Presets,
the two ends of one slider and the minute fields all choose a window. Both displayed
minutes are included. The URL stores start and until as Unix seconds, with
an exclusive upper bound. Live returns to the latest dialog. Live paging
stays open to the full history while the chart shows the last 24 hours.

The topic timeline uses one color per stable ID. Each line shows the periods
with matching turns. A pause longer than 20 minutes separates two periods.
Select a segment for its first turn, or use the start and end times in the
pinned line to go to either boundary. Other labels on that line are topics
on the same turns. Select the name for the topic history. The arrows shift
the window by its width, and Topics folds the lines away.

Hosts may supply sessionChoices to distinguish the current set of selectable
sessions from labels needed to render history. Each refresh replaces this
set. A session's displayed age measures its latest dialog turn.
