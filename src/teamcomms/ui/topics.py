"""Local, source-independent topic discovery. The host supplies authorized turns.

An exchange is a prompt and its replies in one native session. Names and repeated
phrases give us interpretable starting points. Explicit examples teach vocabulary
even when the subject's display name never appears verbatim.
"""
from collections import Counter, defaultdict
from dataclasses import dataclass, field
import re
from urllib.parse import urlsplit


@dataclass
class Turn:
    id: str
    time: float
    session: tuple
    role: str
    text: str
    scope: str = ''


@dataclass
class Exchange:
    turns: list = field(default_factory=list)
    words: set = field(default_factory=set)
    prompt: set = field(default_factory=set)
    phrases: set = field(default_factory=set)
    replies: set = field(default_factory=set)


_WORD = re.compile(r"[^\W_]+(?:[-'][^\W_]+)*")
_NOISE = re.compile(r"(?s)\x60\x60\x60.*?\x60\x60\x60|https?://\S+|[\w./+-]+@[\w.-]+")
_STOP = set("""
about after again all also another any are back been before being both but can
check could day did does doing done each even every file find first for from get
give good great had has have here how into its just know last like look looking
make many more most much need new next now off one only other our out over page
please really right same see should show some still such take tell than that the
their them then there these they think this those through time today too two use
better excellent looks send fix rather complete copy
and not until his her him she because already once nothing any yet may also else
nor either neither another many both few above below always never quickly only
answer task question reply website message subject forwarded error date header read
used using very want was way well were what when where which while who why will
with without work would yes you your i'll i'm don't can't that's there's it's
""".split())


def tokens(text):
    text = re.split(r"(?im)^-+ forwarded message -+|^from: .+@|^on .+ wrote:$", text[:10000])[0]
    return _WORD.findall(_NOISE.sub(" ", text))


def key(text):
    return " ".join(tokens(text)).casefold()


def vocabulary(raw):
    return {w.casefold() for w in raw if 3 <= len(w) <= 32 and w.isalpha() and w.casefold() not in _STOP}


def exchanges(turns):
    current = {}
    result = []
    spellings = defaultdict(Counter)
    for turn in turns:
        human = turn.role in ('user', 'human')
        group = current.get(turn.session)
        # A single prompt can launch hours of work. Only the first two
        # replies share its evidence. Subsequent updates stand on their own.
        if (human or not group or group.turns[0].role not in ('human', 'user')
                or len(group.turns) >= 3 or turn.time - group.turns[0].time > 1800):
            group = current[turn.session] = Exchange()
            result.append(group)
        group.turns.append(turn)
        raw = tokens(turn.text)
        group.words.update(vocabulary(raw))
        if human:
            group.prompt = vocabulary(raw)
        folded = [word.casefold() for word in raw]
        suggest = human and not turn.text.isupper() and not turn.text.lstrip().startswith(('#', '{', '[', '<'))
        mentioned = set()
        for size in (1, 2):
            for i in range(len(raw) - size + 1):
                phrase = " ".join(folded[i:i+size])
                group.phrases.add(phrase)
                if not human:
                    group.replies.add(phrase)
                if suggest and phrase not in mentioned and all(w in group.prompt for w in folded[i:i+size]):
                    mentioned.add(phrase)
                    spellings[phrase][" ".join(raw[i:i+size])] += 1
    return result, spellings


def discover(groups, spellings, known, limit=12):
    """Require distinct prompts, corroboration and a recognizable label."""
    blocked = {key(term) for term in known}
    covered = {word for term in blocked for word in term.split()}
    counts, replies = Counter(), Counter()
    for group in groups:
        counts.update(group.phrases & spellings.keys())
        replies.update(group.replies & spellings.keys())
    candidates = []
    for phrase, forms in spellings.items():
        if phrase in blocked or covered.issuperset(phrase.split()):
            continue
        paired = " " in phrase
        name, _ = forms.most_common(1)[0]
        branded = any(c.isupper() for c in name[1:]) or (
            name[0].isupper() and counts[phrase] >= 5 and len(name) > 4)
        if replies[phrase] < 2 or (not branded and not paired):
            continue
        if sum(forms.values()) < 2 or counts[phrase] < (3 if branded else 4):
            continue
        if not branded and sum(forms.values()) < 3:
            continue
        if len(name) > 48 or len(name) < 3:
            continue
        evidence = {i for i, group in enumerate(groups) if phrase in group.phrases}
        if sum(bool(groups[i].phrases & blocked) for i in evidence) >= len(evidence) * .75:
            continue
        candidates.append((sum(forms.values()) * (2 if paired else 1), name, evidence))
    accepted = []
    for _, name, evidence in sorted(candidates, key=lambda c: (-c[0], c[1])):
        if any(len(evidence & prior) >= .65 * min(len(evidence), len(prior)) for prior in accepted):
            continue
        yield name if not name.islower() else name[0].upper() + name[1:]
        accepted.append(evidence)
        if len(accepted) >= limit:
            break


def associations(groups, topics, examples, *, discounted=None):
    """Yield (turn id, topic id, reason). The host keeps explicit decisions.

    topics maps stable IDs to names/aliases. examples maps IDs to lists of
    (accepted, text). A rejection suppresses its vocabulary as training evidence.
    discounted maps (session name, topic) to phrases that cannot establish
    that subject on their own, even after a restart of the named session.
    """
    discounted = discounted or {}
    phrases = defaultdict(list)
    profiles = {}
    # A one-word alias can have several senses. Remember specific qualifiers
    # from rejected uses without blacklisting the word in other contexts.
    rejected = defaultdict(set)
    qualifiers = defaultdict(set)
    frequencies = Counter(w for group in groups for w in group.words)
    long_names = set()
    for topic, terms in topics.items():
        for term in terms:
            phrase = key(term)
            if phrase:
                phrases[phrase].append(topic)
                if len(phrase.split()) > 2:
                    long_names.add(phrase)
        positive, negative = Counter(), set()
        for accepted, text in examples.get(topic, []):
            raw = tokens(text)
            (positive if accepted else negative).update(vocabulary(raw))
            if not accepted:
                rejected[topic].add(text)
                words = [w.casefold() for w in raw]
                for left, word in zip(words, words[1:]):
                    if left in negative and topic in phrases.get(word, ()):
                        qualifiers[topic, word].add(left)
        if positive:
            profiles[topic] = set(sorted(positive.keys() - negative,
                key=lambda w: (-positive[w], frequencies[w], w))[:24])

    previous = {}
    for group in groups:
        hits = {}
        scope = group.turns[0].scope
        if long_names:
            for turn in group.turns:
                body = " " + key(turn.text) + " "
                group.phrases.update(p for p in long_names if " " + p + " " in body)
        for phrase in sorted(group.phrases & phrases.keys(), key=lambda p: (-len(p), p)):
            for topic in phrases[phrase]:
                if phrase in discounted.get((scope, topic), ()):
                    continue
                if topic in rejected and ' ' not in phrase:
                    blocked = qualifiers.get((topic, phrase), ())
                    # Don't propagate a rejected mention to neighboring turns.
                    # A separate, unqualified mention can still support a match.
                    for turn in group.turns:
                        if turn.text in rejected[topic]:
                            continue
                        words = key(turn.text).split()
                        if any(w == phrase and (i == 0 or words[i-1] not in blocked)
                               for i, w in enumerate(words)):
                            break
                    else:
                        continue
                hits.setdefault(topic, phrase)
        for topic, profile in profiles.items():
            shared = profile & group.words
            if len(shared) >= 2 and len(shared) >= .15 * min(len(profile), len(group.words)):
                hits.setdefault(topic, "Example · " + ", ".join(sorted(shared)[:3]))
        first = group.turns[0]
        # A short continuation can borrow context once. Do not carry a topic
        # indefinitely across changing subjects or restarted sessions.
        if hits:
            previous[first.session] = (group.turns[-1].time, hits)
        elif first.session in previous:
            stamp, prior = previous.pop(first.session)
            if (first.role in ('user', 'human') and first.time - stamp <= 300
                    and len(group.prompt) <= 2 and len(group.words) <= 16):
                hits = {topic: "Follow-up" for topic in prior}
        for turn in group.turns:
            for topic, reason in hits.items():
                yield turn.id, topic, reason


_URL = re.compile(r"(?:\[([^\]\n]{1,180})\]\()?((?:https?://)[^\s<>\x22\x60\]]+)", re.I)


def artifacts(text, titles):
    """Keep references only. Never dereference a destination."""
    found = {}
    for match in _URL.finditer(text):
        label, raw = match.groups()
        url = raw.rstrip(".,;:!?")
        if label:
            # A Markdown destination ends before the first unmatched
            # closing parenthesis, even inside emphasis or a table.
            depth = 0
            for pos, char in enumerate(raw):
                if char == "(":
                    depth += 1
                elif char == ")":
                    if not depth:
                        url = raw[:pos]
                        break
                    depth -= 1
        else:
            emphasis = re.search(r"(\*{1,3}|_{1,3}|~~)$", text[max(0, match.start()-3):match.start()])
            if emphasis:
                url = url.removesuffix(emphasis[0])
        while url.endswith(")") and url.count(")") > url.count("("):
            url = url[:-1]
        try:
            parsed = urlsplit(url)
            if not parsed.hostname or parsed.username or parsed.password or len(url) > 2048 or "\\" in url:
                continue
        except ValueError:
            continue
        tail = parsed.path.rstrip("/").rsplit("/", 1)[-1]
        if re.fullmatch(r"[a-fA-F0-9-]{24,}", tail):
            tail = parsed.hostname + " · " + tail[:8]
        title = titles.get(url) or label or tail or parsed.hostname
        found[url] = str(title)[:120]
    return found


def timeline(rows, gap=20 * 60):
    """Group chronological (turn, timestamp, topic) triples into activity spans.

    Each topic has its own clock. Other topics on the same turns travel with
    the span, without crediting unrelated simultaneous work in other sessions.
    """
    subjects = defaultdict(list)
    stamps = {}
    for turn, stamp, topic in rows:
        subjects[turn].append(str(topic))
        stamps[turn] = stamp
    lanes = defaultdict(list)
    for turn, names in subjects.items():
        stamp = stamps[turn]
        for name in names:
            lane = lanes[name]
            if not lane or stamp - lane[-1]['end'] > gap:
                lane.append(dict(first=turn, start=stamp, count=0, topics=[name]))
            span = lane[-1]
            span.update(last=turn, end=stamp, count=span['count'] + 1)
            for other in names:
                if other not in span['topics']:
                    span['topics'].append(other)
    return dict(lanes)
