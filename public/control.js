// OrionView control panel.
//
// "Selected" is the slide the operator is looking at. "Live" is what the audience sees, and always
// comes from the server's STATUS message, so it survives a refresh and stays in step between windows.

const $ = (id) => document.getElementById(id);

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3000);
}

// ---------- Theme ----------

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('ew-theme', theme);
  const label = theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
  $('themeToggleBtn').title = label;
  $('themeToggleBtn').setAttribute('aria-label', label);
}

applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
$('themeToggleBtn').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
});

// ---------- Connection ----------

let ws;
let status = { obsEnabled: false, obsCount: 0, displayCount: 0, live: null, bgUrl: null, bgColor: null, bannerColor: null };
let restored = false;

function connect() {
  ws = new WebSocket(`ws://${location.host}/?role=control`);
  ws.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);
    if (data.action !== 'STATUS') return;
    if (status.version && status.version !== data.version) location.reload(); // OrionView was updated
    status = data;
    renderStatus();
    // After a refresh, reopen whatever is on the screen so the operator can carry on
    if (!restored) {
      restored = true;
      if (status.live?.item && !loaded) openItem(status.live.item);
    }
  });
  ws.addEventListener('open', () => {
    if ($('closedDialog').open) return location.reload(); // opened again after Quit
    $('status').textContent = 'Connected';
    $('status').className = 'connection';
    renderActions();
  });
  ws.addEventListener('close', () => {
    const quit = $('closedDialog').open;
    $('status').textContent = quit ? 'Closed' : 'Disconnected. If this stays, open OrionView again.';
    $('status').className = quit ? 'connection' : 'connection disconnected';
    renderActions();
    setTimeout(connect, 1500);
  });
  ws.addEventListener('error', () => ws.close());
}

const isConnected = () => ws?.readyState === WebSocket.OPEN;

function send(payload) {
  if (isConnected()) ws.send(JSON.stringify(payload));
  else toast('Not connected, so the screen did not change.');
}

function renderStatus() {
  const { live, obsEnabled, obsCount, displayCount } = status;

  $('tally').classList.toggle('on', !!live);
  $('tallyLabel').textContent = live ? `Live: ${live.reference}` : 'Nothing on screen';

  $('obsToggle').checked = obsEnabled;
  $('obsDetails').hidden = !obsEnabled;
  $('obsStatus').textContent = obsCount ? 'OBS is connected.' : 'Waiting for OBS to connect.';
  $('displayStatus').textContent = displayCount
    ? 'The projector window is open. Double-click it for full screen.'
    : 'Open the window, then drag it to the projector.';
  const light = (isOn, text) => el('span', { className: isOn ? 'light on' : 'light', textContent: text });
  const screens = [
    displayCount ? light(true, 'Projector on') : null,
    obsEnabled ? light(!!obsCount, obsCount ? 'OBS on' : 'OBS waiting') : null,
  ].filter(Boolean);
  $('screensSummary').replaceChildren(...(screens.length ? screens : ['Connect a screen']));
  tick();

  $('bannerColorResetBtn').hidden = !status.bannerColor;
  if (status.bannerColor) $('bannerColorPicker').value = status.bannerColor;
  if (status.bgColor) $('bgColorPicker').value = status.bgColor;

  markSlides();
  markBackgrounds();
  renderActions();
}

// ---------- Clock and on-air timer ----------

const two = (n) => String(n).padStart(2, '0');

function tick() {
  const now = new Date();
  $('clock').textContent = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join(':');
  const seconds = status.liveSince ? Math.max(0, Math.floor((now - status.liveSince) / 1000)) : null;
  const hours = Math.floor(seconds / 3600);
  $('liveTimer').textContent = seconds === null
    ? '' : `${hours ? `${hours}:` : ''}${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}
setInterval(tick, 1000);

// ---------- Screens ----------

// The network address also works from another computer. It can change, so look again each time.
async function showObsUrl() {
  const { address } = await fetch('/api/address').then((res) => res.json()).catch(() => ({}));
  const url = new URL('/overlay.html', location.href);
  $('obsLocalUrl').textContent = url.href;
  if (address) url.hostname = address;
  $('obsUrl').value = url.href;
  $('obsLocalHint').hidden = !address;
}
showObsUrl();
$('screensPanel').addEventListener('beforetoggle', (e) => { if (e.newState === 'open') showObsUrl(); });

$('obsToggle').addEventListener('change', () => send({ action: 'SET_OBS', enabled: $('obsToggle').checked }));

$('openDisplayBtn').addEventListener('click', () => {
  window.open('/display', 'orionview-display', 'popup,width=1280,height=720');
});

$('obsCopyBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('obsUrl').value);
    toast('Address copied');
  } catch {
    $('obsUrl').select();
    toast('Press Ctrl+C to copy the address');
  }
});

// The live monitor is the real output page, drawn at 1920x1080 and scaled down
new ResizeObserver(([entry]) => {
  $('monitorFrame').style.transform = `scale(${entry.contentRect.width / 1920})`;
}).observe($('monitor'));

// ---------- Slides ----------

// The opened chapter or song: { key, type, title, slides, item(idx) }.
// item(idx) describes one slide well enough to reopen it later: { type, payload, index }.
let loaded = null;
let selectedIndex = -1;
let clicksDone = 0; // PowerPoint only: animations already played on the selected slide
let loadToken = 0; // lets a slow answer be ignored when something else was opened since

const liveKey = () => status.live?.item?.key;
const isLoadedLive = () => !!loaded && liveKey() === loaded.key;

function showStart() {
  $('slideList').className = 'slide-list';
  $('slideList').replaceChildren(
    el('div', { className: 'start' },
      el('h3', { textContent: 'Find a verse or a song to begin' }),
      el('p', {}, 'Press ', el('kbd', { textContent: '/' }), ' and type a verse, like yoh 3 16 or john 3 16.'),
      el('p', {}, 'For PowerPoint, open the Slides tab.'),
      el('p', {}, 'It opens here first. Nothing reaches the screen until you press ', el('kbd', { textContent: 'Enter' }), ' or Go live.'))
  );
}

const LIST_CLASS = { bible: 'verses', song: 'stanzas', pres: 'deck' };

function openSlides(next, index, focus, clicks = 0) {
  loaded = next;
  clicksDone = clicks;
  const list = $('slideList');
  list.className = `slide-list ${LIST_CLASS[loaded.type]}`;
  $('previewTitle').textContent = loaded.title;
  list.replaceChildren(...loaded.slides.map((slide, idx) => {
    const badge = el('span', { className: 'badge', textContent: 'Live' });
    const button = el('button', { type: 'button', className: 'slide' });
    if (loaded.type === 'bible') {
      button.append(el('span', { className: 'num', textContent: slide.verseNum }), el('span', { textContent: slide.primary }), badge);
    } else if (loaded.type === 'pres') {
      button.append(slideThumb(slide), el('span', { className: 'num' }, slide.label, el('span', { className: 'clicks' }), badge));
    } else {
      button.classList.toggle('chorus', slide.label === 'Chorus');
      button.append(el('span', { className: 'num' }, slide.label, badge), el('span', { textContent: slide.primary }));
    }
    button.addEventListener('click', () => selectSlide(idx));
    button.addEventListener('dblclick', goLive);
    return button;
  }));
  list.scrollTop = 0;
  selectedIndex = Math.min(Math.max(index, 0), loaded.slides.length - 1);
  syncSelection(focus);
  renderSchedule();
}

function syncSelection(focus) {
  if (loaded.type === 'bible') $('verse').value = loaded.slides[selectedIndex].verseNum;
  markSlides();
  markSchedule();
  renderActions();
  const button = $('slideList').children[selectedIndex];
  button?.scrollIntoView({ block: 'nearest' });
  if (focus) button?.focus({ preventScroll: true });
}

// While this chapter or song is live, moving through it moves the screen too.
// Opening a different one never changes the screen until the operator goes live.
function selectSlide(idx, clicks = 0) {
  if (!loaded || idx < 0 || idx >= loaded.slides.length) return;
  selectedIndex = idx;
  clicksDone = clicks;
  syncSelection($('slideList').contains(document.activeElement));
  if (isLoadedLive()) goLive();
}

// Next and previous. A live PowerPoint slide plays its animations before moving on, and
// going back returns to the end of the previous slide, as PowerPoint does.
const clicksOn = (idx) => loaded?.slides[idx]?.clicks || 0;
const canPlay = (by) => isLoadedLive() && (by > 0 ? clicksDone < clicksOn(selectedIndex) : clicksDone > 0);

function move(by) {
  if (canPlay(by)) selectSlide(selectedIndex, clicksDone + by);
  else selectSlide(selectedIndex + by, by < 0 && isLoadedLive() ? clicksOn(selectedIndex - 1) : 0);
}

function markSlides() {
  if (!loaded) return;
  const liveIndex = isLoadedLive() ? status.live.item.index : -1;
  [...$('slideList').children].forEach((button, idx) => {
    button.toggleAttribute('aria-current', idx === selectedIndex);
    if (idx === selectedIndex) button.setAttribute('aria-current', 'true');
    button.classList.toggle('live', idx === liveIndex);
    const total = clicksOn(idx);
    if (total) {
      const all = `${total} ${total === 1 ? 'animation' : 'animations'}`;
      button.querySelector('.clicks').textContent = idx === liveIndex ? `${status.live.item.clicks} of ${all}` : all;
    }
  });
}

function renderActions() {
  $('prevBtn').disabled = !loaded || (selectedIndex <= 0 && !canPlay(-1));
  $('nextBtn').disabled = !loaded || (selectedIndex >= loaded.slides.length - 1 && !canPlay(1));
  $('addToScheduleBtn').disabled = !loaded;
  $('goLiveBtn').disabled = !loaded || !isConnected();
  $('clearBtn').disabled = !status.live || !isConnected();
}

function goLive() {
  const slide = loaded?.slides[selectedIndex];
  if (!slide) return;
  if (loaded.type === 'pres') {
    send({ action: 'SHOW', reference: slide.reference, slides: { id: loaded.id, slide: selectedIndex, step: clicksDone }, item: { key: loaded.key, ...loaded.item(selectedIndex), clicks: clicksDone } });
    return;
  }
  send({ action: 'SHOW', primary: slide.primary, secondary: '', reference: slide.reference, item: { key: loaded.key, ...loaded.item(selectedIndex) } });
}

function clearText() {
  if (status.live) send({ action: 'HIDE' });
}

$('goLiveBtn').addEventListener('click', goLive);
$('clearBtn').addEventListener('click', clearText);
$('prevBtn').addEventListener('click', () => move(-1));
$('nextBtn').addEventListener('click', () => move(1));

// ---------- Library tabs ----------

function showTab(name) {
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.tab === name)));
  for (const tab of ['bible', 'sw', 'en', 'pres']) $(`tab-${tab}`).hidden = tab !== name;
}

document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.tab)));

// ---------- Bible ----------

let books = [];
let chapterData = null; // server answer for the opened chapter

const versionEl = $('bibleVersion');
versionEl.value = localStorage.getItem('ew-bible') === 'en' ? 'en' : 'sw';

const bookName = (b) => (versionEl.value === 'en' ? b.english : b.swahili);

const booksReady = fetch('/api/books')
  .then((res) => res.json())
  .then((list) => {
    books = list;
    $('book').replaceChildren(
      el('option', { value: '', textContent: 'Choose a book' }),
      ...books.map((b) => el('option', { value: b.english, textContent: `${b.swahili} / ${b.english}` }))
    );
  });

function openChapterSlides(index, focus) {
  const { book, chapter, verses } = chapterData;
  const title = `${bookName({ english: book, swahili: chapterData.book_swahili })} ${chapter}`;
  openSlides({
    key: `bible:${book}:${chapter}`,
    type: 'bible',
    title,
    slides: verses.map((v) => ({
      // John 7:53 has no Swahili of its own (it is part of 8:1), so fall back to English
      primary: (versionEl.value === 'sw' && v.swahili_text) || v.english_text,
      reference: `${title}:${v.verse}`,
      verseNum: v.verse,
    })),
    item: (idx) => ({ type: 'bible', payload: { book, chapter, verse: verses[idx].verse }, index: idx }),
  }, index, focus);
}

async function openChapter(book, chapter, verse, focus) {
  const token = ++loadToken;
  await booksReady;
  const res = await fetch(`/api/bible/chapter?book=${encodeURIComponent(book)}&chapter=${encodeURIComponent(chapter)}`);
  const data = await res.json();
  if (token !== loadToken) return;
  const known = books.find((b) => b.english === book);
  if (!res.ok) {
    toast(`${known ? bookName(known) : book} has no chapter ${chapter}`);
    return;
  }

  chapterData = data;
  $('book').value = data.book;
  $('chapter').value = data.chapter;
  const index = data.verses.findIndex((v) => v.verse === Number(verse || 1));
  if (index === -1) toast(`Chapter ${data.chapter} ends at verse ${data.verses.length}`);
  openChapterSlides(index === -1 ? data.verses.length - 1 : index, focus);
}

function openFromFields(focus) {
  const book = $('book').value;
  if (book) openChapter(book, $('chapter').value || 1, $('verse').value || 1, focus);
}

$('book').addEventListener('change', () => {
  $('chapter').value = 1;
  $('verse').value = 1;
  openFromFields();
});
$('chapter').addEventListener('change', () => {
  $('verse').value = 1;
  openFromFields();
});
$('verse').addEventListener('change', () => openFromFields());

versionEl.addEventListener('change', () => {
  localStorage.setItem('ew-bible', versionEl.value);
  updateHint();
  if (loaded?.type !== 'bible') return;
  openChapterSlides(selectedIndex);
  if (isLoadedLive()) goLive();
});

// Short forms that are not simply the start of the name
const SHORT_NAMES = {
  mt: 'Matthew', mk: 'Mark', lk: 'Luke', yn: 'John', jn: 'John', mdo: 'Acts', flp: 'Philippians', php: 'Philippians',
  flm: 'Philemon', phm: 'Philemon', '1kor': '1 Corinthians', '2kor': '2 Corinthians', '1the': '1 Thessalonians',
  '2the': '2 Thessalonians', '1fal': '1 Kings', '2fal': '2 Kings', '1sam': '1 Samuel', '2sam': '2 Samuel',
  '1nya': '1 Chronicles', '2nya': '2 Chronicles', '1pet': '1 Peter', '2pet': '2 Peter', dn: 'Daniel', ps: 'Psalms',
};
const squash = (s) => s.toLowerCase().replace(/[^\p{L}\d]/gu, '');

function findBook(text) {
  const q = squash(text);
  if (!q) return null;
  const names = (b) => [squash(b.swahili), squash(b.english)];
  return (
    books.find((b) => names(b).includes(q)) ||
    books.find((b) => squash(bookName(b)).startsWith(q)) ||
    books.find((b) => names(b).some((n) => n.startsWith(q))) ||
    books.find((b) => b.english === SHORT_NAMES[q]) ||
    // Swahili prefixes: "kor" in Wakorintho, "law" in Mambo ya Walawi
    (q.length > 2 && books.find((b) => names(b).some((n) => n.includes(q)))) ||
    null
  );
}

// "yoh 3 16", "John 3:16", "1kor 13" -> { book, chapter, verse }
function parseReference(text) {
  const match = text.trim().match(/^(\d?\s*[^\d]+?)[\s.]*(?:(\d+)(?:[\s:.,]+(\d+))?)?[\s:.,]*$/u);
  const book = match && findBook(match[1]);
  return book && { book, chapter: Number(match[2] || 1), verse: Number(match[3] || 1) };
}

function updateHint() {
  const text = $('quickRef').value;
  const ref = parseReference(text);
  $('quickHint').classList.toggle('match', !!ref);
  $('quickHint').textContent = ref
    ? `${bookName(ref.book)} ${ref.chapter}:${ref.verse}, press Enter to open`
    : text.trim() ? 'No book matches that name' : '';
}

$('quickRef').addEventListener('input', updateHint);
$('quickRef').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const ref = parseReference($('quickRef').value);
  if (!ref) return;
  openChapter(ref.book.english, ref.chapter, ref.verse, true);
  $('quickRef').value = '';
  updateHint();
});

// ---------- Songs ----------

// By song book: sw is Nyimbo za Kristo, tzr is Tenzi za Rohoni, en is the English hymns.
// Both Swahili books share the Nyimbo tab, where one is chosen at a time.
const songs = { sw: [], tzr: [], en: [] };
const songTabs = {
  sw: { list: $('songListSw'), search: $('songSearchSw'), book: () => $('songBook').value },
  en: { list: $('songListEn'), search: $('songSearchEn'), book: () => 'en' },
};
const tabOfBook = (book) => (book === 'en' ? 'en' : 'sw');

const SONG_BOOK_KEY = 'ew-song-book';
$('songBook').value = localStorage.getItem(SONG_BOOK_KEY) === 'tzr' ? 'tzr' : 'sw';

function chooseSongBook(book) {
  $('songBook').value = book;
  localStorage.setItem(SONG_BOOK_KEY, book);
  renderSongList('sw');
}

$('songBook').addEventListener('change', () => chooseSongBook($('songBook').value));

const songNumber = (id) => id.replace(/^\D+/, ''); // n26a -> 26a

// Lower case, no punctuation, single spaces: "Oh, now I see" -> "oh now i see"
const plainWords = (s) => s.toLowerCase().replace(/['’‘`]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim();

// One slide per stanza
const splitStanzas = (lyrics) => lyrics.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);

// Lyrics as one searchable string, so a phrase is found even where it runs over a line break
function indexSong({ id, title, lyrics }) {
  const lines = splitStanzas(lyrics)
    .flatMap((stanza, slide) => stanza.split('\n').map((l) => ({ text: l.trim(), slide })))
    .filter((l) => plainWords(l.text) && plainWords(l.text) !== 'chorus');
  return { id, title, lines, words: lines.map((l) => ` ${plainWords(l.text)}`).join('') };
}

// The lyric line where the match starts: its text is shown under the title, and its slide is opened
function lineWith(song, text) {
  const at = song.words.indexOf(` ${text}`);
  let end = 0;
  return song.lines.find((l) => (end += plainWords(l.text).length + 1) > at);
}

function matchingSongs(book, text) {
  const q = text.trim();
  if (/^\d+$/.test(q)) {
    return songs[book].filter((s) => songNumber(s.id).startsWith(q));
  }
  const byTitle = songs[book].filter((s) => squash(s.title).includes(squash(q)));
  const words = plainWords(q);
  if (words.length < 3) return byTitle; // one or two letters would match nearly every song

  const others = songs[book].filter((s) => !byTitle.includes(s));
  const withLine = (parts) => others
    .filter((s) => parts.every((part) => s.words.includes(` ${part}`)))
    .map((s) => ({ ...s, line: lineWith(s, parts[0]) }));
  const byPhrase = withLine([words]);
  if (byTitle.length || byPhrase.length) return [...byTitle, ...byPhrase];
  // The exact phrase is nowhere, so accept the same words in any order
  return withLine(words.split(' '));
}

function renderSongList(tab) {
  const { list, search } = songTabs[tab];
  const book = songTabs[tab].book();
  const found = matchingSongs(book, search.value);
  list.replaceChildren(
    ...(found.length
      ? found.map((song) => {
          const button = el('button', { type: 'button' },
            el('span', { className: 'num', textContent: songNumber(song.id) }), el('span', { textContent: song.title }));
          if (song.line) button.append(el('span', { className: 'line', textContent: song.line.text }));
          button.dataset.id = song.id;
          button.addEventListener('click', () => openSong(book, song.id, song.line?.slide ?? 0, true));
          return el('li', {}, button);
        })
      : [el('li', { className: 'empty', textContent: 'No song matches. Try fewer words, or its number.' })])
  );
  markSong();
}

function markSong() {
  for (const { list, book } of Object.values(songTabs)) {
    list.querySelectorAll('button').forEach((button) => {
      if (loaded?.key === `song:${book()}:${button.dataset.id}`) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  }
}

async function openSong(lang, id, index, focus) {
  const token = ++loadToken;
  const res = await fetch(`/api/songs/${encodeURIComponent(id)}?lang=${lang}`);
  if (token !== loadToken) return;
  if (!res.ok) {
    toast('That song could not be found');
    return;
  }
  const { title, lyrics } = await res.json();
  if (token !== loadToken) return;

  const name = title.replace(/\.$/, '');
  let verseNum = 0;
  openSlides({
    key: `song:${lang}:${id}`,
    type: 'song',
    title: name,
    slides: splitStanzas(lyrics).map((text) => {
      const label = /^chorus\b/i.test(text) ? 'Chorus' : `Verse ${++verseNum}`;
      return { label, primary: text.replace(/^chorus\s*/i, '').trim(), reference: `${name}, ${label.toLowerCase()}` };
    }),
    item: (idx) => ({ type: 'song', payload: { lang, id, title: name }, index: idx }),
  }, index, focus);
  markSong();
}

for (const book of Object.keys(songs)) {
  fetch(`/api/songs?lang=${book}`).then((res) => res.json()).then((list) => {
    songs[book] = list.map(indexSong);
    if (book === 'tzr') {
      // With only one Swahili book there is nothing to choose
      $('songBookField').hidden = !list.length;
      if (!list.length) $('songBook').value = 'sw';
    }
    renderSongList(tabOfBook(book));
  });
}

for (const [tab, { search, book }] of Object.entries(songTabs)) {
  search.addEventListener('input', () => renderSongList(tab));
  search.addEventListener('keydown', (e) => {
    const [first] = matchingSongs(book(), search.value);
    if (e.key === 'Enter' && search.value.trim() && first) openSong(book(), first.id, first.line?.slide ?? 0, true);
  });
}

// ---------- PowerPoint ----------

const SVG_NS = 'http://www.w3.org/2000/svg';

// A still picture of one slide, drawn from the same file the screens play
function slideThumb({ file, width, height, layers }) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('class', 'thumb');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(...layers.map((layer) => {
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `${file}#${layer}`);
    return use;
  }));
  return svg;
}

const SETUP_TEXT = {
  downloading: 'Setting up PowerPoint support. You can use the Bible and songs meanwhile. Downloaded: ',
  unpacking: 'Setting up PowerPoint support. Almost ready.',
  failed: 'PowerPoint support could not be set up. The OrionView window shows the reason. Close and start OrionView to try again.',
};

let presentations = [];

async function loadPresentations() {
  const answer = await (await fetch('/api/presentations')).json();
  const { canAdd, setup } = answer;
  presentations = answer.presentations;
  $('addPresBtn').hidden = !canAdd;
  $('presHelp').hidden = canAdd || !!setup;
  $('presSetup').hidden = canAdd || !setup;
  if (setup) {
    $('presSetup').textContent = SETUP_TEXT[setup.state] + (setup.state === 'downloading' ? `${setup.percent}%` : '');
    if (!canAdd && setup.state !== 'failed') setTimeout(loadPresentations, 3000);
  }
  $('presList').replaceChildren(...(presentations.length
    ? presentations.map(({ id, name, slideCount }) => {
        const open = el('button', { type: 'button', className: 'open' },
          el('span', { textContent: name }),
          el('span', { className: 'line', textContent: `${slideCount} ${slideCount === 1 ? 'slide' : 'slides'}` }));
        open.dataset.id = id;
        open.addEventListener('click', () => openPresentation(id, 0, true));
        const remove = el('button', { type: 'button', className: 'tool', title: 'Delete' }, icon('close'));
        remove.setAttribute('aria-label', `Delete ${name}`);
        remove.addEventListener('click', () => askDelete('presentation', `/api/presentations/${id}`, loadPresentations));
        return el('li', { className: 'pres' }, open, remove);
      })
    : [el('li', { className: 'empty', textContent: canAdd ? 'No presentations yet. Animations and transitions are kept.' : 'No presentations yet.' })]));
  markPresentation();
}

function markPresentation() {
  $('presList').querySelectorAll('.open').forEach((button) => {
    if (loaded?.key === `pres:${button.dataset.id}`) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
}

async function openPresentation(id, index, focus, clicks) {
  const token = ++loadToken;
  const res = await fetch(`/api/presentations/${encodeURIComponent(id)}`);
  if (token !== loadToken) return;
  if (!res.ok) {
    toast('That presentation was deleted');
    return;
  }
  const { name, width, height, slides } = await res.json();
  if (token !== loadToken) return;
  openSlides({
    key: `pres:${id}`,
    id,
    type: 'pres',
    title: name,
    slides: slides.map((slide, idx) => ({
      ...slide, width, height, file: `/presentations/${id}/slides.svg`, label: `Slide ${idx + 1}`, reference: `${name}, slide ${idx + 1}`,
    })),
    item: (idx) => ({ type: 'pres', payload: { id, title: name }, index: idx }),
  }, index, focus, clicks);
  markPresentation();
}

$('addPresBtn').addEventListener('click', () => $('presFile').click());
$('presFile').addEventListener('change', async () => {
  const file = $('presFile').files[0];
  if (!file) return;
  const body = new FormData();
  body.append('file', file);
  $('presFile').value = '';
  $('addPresBtn').disabled = true;
  $('addPresLabel').textContent = 'Preparing slides, please wait';
  try {
    const res = await fetch('/api/presentations', { method: 'POST', body });
    const answer = await res.json().catch(() => ({ error: 'That file could not be added. The limit is 200 MB.' }));
    if (!res.ok) throw new Error(answer.error);
    await loadPresentations();
    openPresentation(answer.id, 0, true);
    toast(`Added ${answer.name}`);
  } catch (err) {
    toast(err.message);
  } finally {
    $('addPresBtn').disabled = false;
    $('addPresLabel').textContent = 'Add PowerPoint';
  }
});

// ---------- Schedule ----------

const SCHEDULE_KEY = 'ew-schedule';

function loadSavedSchedule() {
  try {
    const saved = JSON.parse(localStorage.getItem(SCHEDULE_KEY));
    return Array.isArray(saved) ? saved.filter((s) => s && s.id && s.payload && ['bible', 'song', 'pres'].includes(s.type)) : [];
  } catch {
    return [];
  }
}

let schedule = loadSavedSchedule();
let scheduleSeq = schedule.reduce((max, s) => Math.max(max, s.id), 0);

function changeSchedule(next) {
  schedule = next;
  localStorage.setItem(SCHEDULE_KEY, JSON.stringify(schedule));
  renderSchedule();
}

function isCurrentItem({ type, payload }) {
  if (!loaded) return false;
  if (type === 'pres') return loaded.key === `pres:${payload.id}`;
  if (type === 'song') return loaded.key === `song:${payload.lang}:${payload.id}`;
  return loaded.key === `bible:${payload.book}:${payload.chapter}` && loaded.slides[selectedIndex].verseNum === payload.verse;
}

function moveItem(idx, by) {
  const next = [...schedule];
  next.splice(idx + by, 0, ...next.splice(idx, 1));
  changeSchedule(next);
  // Keep keyboard focus on the item that moved
  const tools = $('scheduleList').children[idx + by].querySelectorAll('.tool');
  (tools[by < 0 ? 0 : 1].disabled ? tools[by < 0 ? 1 : 0] : tools[by < 0 ? 0 : 1]).focus();
}

function renderSchedule() {
  if (!schedule.length) {
    $('scheduleList').replaceChildren(el('li', { className: 'empty', textContent: 'Prepare the service here. Open a verse, song or presentation, then choose Add to schedule.' }));
    return;
  }
  $('scheduleList').replaceChildren(...schedule.map((item, idx) => {
    const tool = (name, label, disabled, action) => {
      const button = el('button', { type: 'button', className: 'tool', title: label, disabled }, icon(name));
      button.setAttribute('aria-label', `${label}: ${item.label}`);
      button.addEventListener('click', action);
      return button;
    };
    const open = el('button', { type: 'button', className: 'open', textContent: item.label });
    open.addEventListener('click', () => openItem(item, true));
    return el('li', { className: isCurrentItem(item) ? 'current' : '' }, open,
      tool('up', 'Move up', idx === 0, () => moveItem(idx, -1)),
      tool('down', 'Move down', idx === schedule.length - 1, () => moveItem(idx, 1)),
      tool('close', 'Remove', false, () => changeSchedule(schedule.filter((s) => s.id !== item.id))));
  }));
}

function markSchedule() {
  schedule.forEach((item, idx) => $('scheduleList').children[idx]?.classList.toggle('current', isCurrentItem(item)));
}

function openItem({ type, payload, index = 0, clicks = 0 }, focus) {
  if (type === 'pres') {
    showTab('pres');
    return openPresentation(payload.id, index, focus, clicks);
  }
  if (type === 'bible') {
    showTab('bible');
    return openChapter(payload.book, payload.chapter, payload.verse, focus);
  }
  showTab(tabOfBook(payload.lang));
  if (payload.lang !== 'en' && payload.lang !== $('songBook').value) chooseSongBook(payload.lang);
  return openSong(payload.lang, payload.id, index, focus);
}

$('addToScheduleBtn').addEventListener('click', () => {
  const { type, payload } = loaded.item(selectedIndex);
  const label = type === 'bible' ? loaded.slides[selectedIndex].reference : loaded.title;
  changeSchedule([...schedule, { id: ++scheduleSeq, label, type, payload }]);
  toast(`Added ${label}`);
  // Back to the slide, so Enter goes live instead of adding the item again
  syncSelection(true);
});

// ---------- Background and colours ----------

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;

function markBackgrounds() {
  $('bgGallery').querySelectorAll('[data-url]').forEach((thumb) => {
    const active = thumb.dataset.url ? thumb.dataset.url === status.bgUrl : !status.bgUrl && !status.bgColor;
    thumb.setAttribute('aria-pressed', String(active));
  });
}

function backgroundThumb(url, idx) {
  const thumb = el('button', { type: 'button', className: 'bg-thumb' });
  thumb.dataset.url = url;
  thumb.setAttribute('aria-label', `Background ${idx + 1}`);
  if (VIDEO_EXT_RE.test(url)) {
    const video = el('video', { src: url, muted: true, loop: true, playsInline: true, preload: 'metadata' });
    thumb.append(video);
    thumb.addEventListener('pointerenter', () => video.play().catch(() => {}));
    thumb.addEventListener('pointerleave', () => video.pause());
  } else {
    thumb.style.backgroundImage = `url("${url}")`;
  }
  thumb.addEventListener('click', () => send({ action: 'SET_BG', url }));

  const item = el('div', { className: 'bg-item' }, thumb);
  if (!url.startsWith('/uploads/')) return item; // default images stay with the app

  const remove = el('button', { type: 'button', className: 'bg-delete', title: 'Delete background' }, icon('close'));
  remove.setAttribute('aria-label', `Delete background ${idx + 1}`);
  remove.addEventListener('click', () => askDelete('background', `/api/backgrounds/${encodeURIComponent(url.split('/').pop())}`, loadBackgrounds));
  item.append(remove);
  return item;
}

async function loadBackgrounds() {
  const urls = await (await fetch('/api/backgrounds')).json();
  const none = el('button', { type: 'button', className: 'bg-thumb plain', textContent: 'None' });
  none.dataset.url = '';
  none.addEventListener('click', () => send({ action: 'SET_BG', url: null }));
  const add = el('button', { type: 'button', className: 'bg-thumb plain', textContent: 'Add file' });
  add.addEventListener('click', () => $('bgFile').click());
  $('bgGallery').replaceChildren(
    el('div', { className: 'bg-item' }, none), el('div', { className: 'bg-item' }, add), ...urls.map(backgroundThumb));
  markBackgrounds();
}

let deleting = null;
function askDelete(what, url, reload) {
  deleting = { what, url, reload };
  $('deleteHeading').textContent = `Delete this ${what}?`;
  $('deleteConfirm').textContent = `Delete ${what}`;
  $('deleteDialog').returnValue = '';
  $('deleteDialog').showModal();
}

$('deleteDialog').addEventListener('close', async () => {
  if ($('deleteDialog').returnValue !== 'delete') return;
  const { what, url, reload } = deleting;
  const res = await fetch(url, { method: 'DELETE' });
  toast(res.ok ? `The ${what} was deleted` : `The ${what} could not be deleted`);
  reload();
});

$('bgFile').addEventListener('change', async () => {
  const file = $('bgFile').files[0];
  if (!file) return;
  toast('Adding background');
  const body = new FormData();
  body.append('image', file);
  $('bgFile').value = '';
  try {
    const res = await fetch('/api/upload-bg', { method: 'POST', body });
    if (!res.ok) throw new Error();
    const { url } = await res.json();
    await loadBackgrounds();
    send({ action: 'SET_BG', url });
    toast('Background added');
  } catch {
    toast('That file could not be added. Use an image or video under 200 MB.');
  }
});

$('bgColorPicker').addEventListener('change', (e) => send({ action: 'SET_BG', color: e.target.value }));
$('bannerColorPicker').addEventListener('change', (e) => send({ action: 'SET_BANNER_COLOR', color: e.target.value }));
$('bannerColorResetBtn').addEventListener('click', () => {
  send({ action: 'SET_BANNER_COLOR', color: null });
  $('bannerColorPicker').value = '#0d1b2a';
});

// ---------- Updates ----------

let update = null;
let updating = false;

function renderUpdates() {
  const { version, available, notes, supported, reason, error, checkedAt } = update;
  $('aboutVersion').textContent = `Version ${version}`;
  $('updateBtn').hidden = !available;
  $('updateHeading').textContent = available ? `OrionView ${available} is ready to install` : `OrionView ${version}`;
  $('updateState').textContent = available
    ? `You have ${version}. The app restarts by itself, and your backgrounds, presentations and schedule stay.`
    : reason || error || (checkedAt ? 'You have the newest version.' : 'Not checked yet.');
  $('updateNotes').hidden = !notes;
  $('updateNotes').textContent = notes;
  $('updateNow').hidden = !supported;
  $('updateNow').textContent = available ? 'Update now' : 'Check for updates';
  $('updateLater').textContent = available ? 'Later' : 'Close';
}

async function loadUpdates(path = '/api/update', options) {
  update = await (await fetch(path, options)).json();
  renderUpdates();
}

async function checkUpdates() {
  $('updateState').textContent = 'Checking...';
  $('updateNow').disabled = true;
  await loadUpdates('/api/update/check', { method: 'POST' }).catch(() => { $('updateState').textContent = 'OrionView did not answer. Check that it is still running.'; });
  $('updateNow').disabled = false;
}

function openUpdates() {
  $('aboutDialog').close();
  $('updateDialog').showModal();
}

async function installUpdate() {
  updating = true;
  $('updateNow').disabled = $('updateLater').disabled = true;
  $('updateState').textContent = 'Downloading the update...';
  const res = await fetch('/api/update', { method: 'POST' }).catch(() => null);
  const answer = await res?.json().catch(() => null);
  if (res?.ok) {
    // The page reloads by itself when the new version answers
    $('updateState').textContent = 'Installing. OrionView restarts in a moment.';
    setTimeout(() => finish('The new version did not start, so OrionView kept the version you had.'), 45000);
  } else {
    finish(answer?.error || 'OrionView did not answer. Check that it is still running.');
  }
  function finish(message) {
    updating = false;
    $('updateNow').disabled = $('updateLater').disabled = false;
    $('updateState').textContent = message;
  }
}

$('updateBtn').addEventListener('click', openUpdates);
$('aboutUpdateBtn').addEventListener('click', () => { openUpdates(); checkUpdates(); });
$('updateLater').addEventListener('click', () => $('updateDialog').close());
$('updateNow').addEventListener('click', () => (update.available ? installUpdate() : checkUpdates()));
$('updateDialog').addEventListener('cancel', (e) => { if (updating) e.preventDefault(); });

loadUpdates().catch(() => {});
setTimeout(() => loadUpdates().catch(() => {}), 10000); // the first check runs while the page opens
setInterval(() => { if (!updating && !$('updateDialog').open) loadUpdates().catch(() => {}); }, 60 * 60 * 1000);

// ---------- Quit ----------

function askQuit() {
  $('quitText').textContent = status.live
    ? `“${status.live.reference}” is on the screen now. The projector and OBS will go empty.`
    : 'The projector and OBS will go empty. Your schedule and files are kept.';
  $('quitDialog').returnValue = '';
  $('quitDialog').showModal();
}

$('quitBtn').addEventListener('click', askQuit);
$('quitDialog').addEventListener('close', async () => {
  if ($('quitDialog').returnValue !== 'quit') return;
  const res = await fetch('/api/quit', { method: 'POST' }).catch(() => null);
  if (res?.ok) $('closedDialog').showModal();
  else toast('OrionView did not answer. It may be closed already.');
});
$('closedDialog').addEventListener('cancel', (e) => e.preventDefault());

// ---------- Find anything (Ctrl+K) ----------

const COMMANDS = [
  { name: 'Clear the screen', run: clearText },
  { name: 'Open projector window', run: () => $('openDisplayBtn').click() },
  { name: 'Add PowerPoint', run: () => { showTab('pres'); if (!$('addPresBtn').hidden) $('addPresBtn').click(); } },
  { name: 'Switch between dark and light', run: () => $('themeToggleBtn').click() },
  { name: 'Check for updates', run: () => { openUpdates(); checkUpdates(); } },
  { name: 'Keyboard shortcuts', run: () => $('keysDialog').showModal() },
  { name: 'About OrionView, contacts and donations', run: () => $('aboutDialog').showModal() },
  { name: 'Quit OrionView', run: askQuit },
];
const MAX_PER_KIND = 5;
let found = [];
let foundIndex = 0;

function findAnything(text) {
  const q = plainWords(text);
  const commands = COMMANDS.filter((c) => plainWords(c.name).includes(q)).map((c) => ({ kind: 'Command', ...c }));
  if (!q) return commands;

  const ref = parseReference(text);
  const verse = ref && { kind: 'Bible', name: `${bookName(ref.book)} ${ref.chapter}:${ref.verse}`,
    run: () => openItem({ type: 'bible', payload: { book: ref.book.english, chapter: ref.chapter, verse: ref.verse } }, true) };
  const songsIn = (lang, kind) => matchingSongs(lang, text).slice(0, MAX_PER_KIND).map((s) => ({
    kind, name: s.title, line: s.line?.text || `Number ${songNumber(s.id)}`,
    run: () => openItem({ type: 'song', payload: { lang, id: s.id }, index: s.line?.slide ?? 0 }, true),
  }));
  const decks = presentations.filter((p) => plainWords(p.name).includes(q)).slice(0, MAX_PER_KIND)
    .map((p) => ({ kind: 'Slides', name: p.name, run: () => openItem({ type: 'pres', payload: { id: p.id } }, true) }));
  // "clear" means the command, even though songs contain the word too
  const starts = (c) => plainWords(c.name).startsWith(q);
  return [...commands.filter(starts), ...(verse ? [verse] : []), ...decks, ...songsIn('sw', songs.tzr.length ? 'NZK' : 'Nyimbo'), ...songsIn('tzr', 'TZR'), ...songsIn('en', 'Hymns'), ...commands.filter((c) => !starts(c))];
}

function markFound(idx) {
  foundIndex = idx;
  [...$('paletteList').children].forEach((row, i) => row.setAttribute('aria-selected', String(i === idx)));
  const row = found.length ? $('paletteList').children[idx] : null;
  row?.scrollIntoView({ block: 'nearest' });
  if (row) $('paletteInput').setAttribute('aria-activedescendant', row.id);
  else $('paletteInput').removeAttribute('aria-activedescendant');
}

function renderFound() {
  found = findAnything($('paletteInput').value);
  $('paletteList').replaceChildren(...(found.length
    ? found.map(({ kind, name, line }, idx) => {
        const row = el('li', { id: `found-${idx}` }, el('span', { className: 'name', textContent: name }), el('span', { className: 'kind', textContent: kind }));
        if (line) row.append(el('span', { className: 'line', textContent: line }));
        row.setAttribute('role', 'option');
        row.addEventListener('pointermove', () => { if (foundIndex !== idx) markFound(idx); });
        row.addEventListener('click', () => runFound(idx));
        return row;
      })
    : [el('li', { className: 'empty', textContent: 'Nothing matches. Try a verse like yoh 3 16, or words from a song.' })]));
  markFound(0);
}

function runFound(idx) {
  const item = found[idx];
  if (!item) return;
  $('palette').close();
  item.run();
}

function openPalette() {
  if (document.querySelector('dialog[open]')) return;
  if ($('screensPanel').matches(':popover-open')) $('screensPanel').hidePopover();
  $('paletteInput').value = '';
  $('palette').showModal();
  renderFound();
}

$('paletteBtn').addEventListener('click', openPalette);
$('paletteInput').addEventListener('input', renderFound);
$('paletteInput').addEventListener('keydown', (e) => {
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (by && found.length) {
    e.preventDefault();
    markFound((foundIndex + by + found.length) % found.length);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runFound(foundIndex);
  }
});
// A click outside the window closes it
$('palette').addEventListener('click', (e) => { if (e.target === $('palette')) $('palette').close(); });

// ---------- Keyboard ----------

document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  e.preventDefault();
  openPalette();
});

$('keysBtn').addEventListener('click', () => $('keysDialog').showModal());
$('aboutBtn').addEventListener('click', () => $('aboutDialog').showModal());
$('aboutDialog').addEventListener('close', () => { $('giveCopyBtn').textContent = 'Copy number'; });
// Answers on the button, because a toast would be behind the open window
$('giveCopyBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('giveNumber').textContent.replace(/\s/g, ''));
    $('giveCopyBtn').textContent = 'Copied';
  } catch {
    getSelection().selectAllChildren($('giveNumber'));
    $('giveCopyBtn').textContent = 'Press Ctrl+C';
  }
});

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  if (document.querySelector('dialog[open]')) return;
  // With the screens panel open, Esc closes the panel; the slide keys keep working
  if (e.key === 'Escape' && $('screensPanel').matches(':popover-open')) return;

  const target = e.target;
  if (target.matches('input, select, textarea')) {
    if (e.key === 'Escape') target.blur();
    if (e.key === 'Enter' && (target.id === 'chapter' || target.id === 'verse')) openFromFields(true);
    return;
  }

  const otherButton = target.closest('button:not(.slide)');
  const step = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ' ': 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 }[e.key];
  if (e.key === '/') {
    e.preventDefault();
    [$('quickRef'), $('songSearchSw'), $('songSearchEn')].find((input) => !input.closest('[hidden]'))?.select();
  } else if (e.key === 'Escape') {
    clearText();
  } else if (step && !(e.key === ' ' && otherButton)) {
    e.preventDefault();
    move(step);
  } else if (e.key === 'Enter' && !otherButton) {
    e.preventDefault();
    if (!e.repeat) goLive();
  }
});

// ---------- Start ----------

showStart();
renderSchedule();
loadBackgrounds();
loadPresentations();
connect();
