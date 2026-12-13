import { describe, expect, it } from 'vitest';
import { classifyStage1 } from '../src/filter';
import { defaultSettings, resolveSettings, type Settings } from '../src/settings';

const enc = encodeURIComponent;
const S = (over: Partial<Settings> = {}) => resolveSettings({ ...defaultSettings(), ...over });
const run = (url: string, title = '', settings = S()) => classifyStage1({ url, title }, settings);
const keep = (terms: string[], lookupType: string, source: string) =>
  expect.objectContaining({ kind: 'keep', terms, lookupType, source });

describe('search engines', () => {
  it.each([
    ['google', `https://www.google.com/search?q=${enc('承る 意味')}&oq=x&sourceid=chrome&ie=UTF-8`],
    ['google', `https://www.google.co.jp/search?q=${enc('承る 意味')}&sca_esv=1&ei=abc`],
    ['google', `https://www.google.co.jp/search?q=%E6%89%BF%E3%82%8B+%E6%84%8F%E5%91%B3`],
    ['bing', `https://www.bing.com/search?q=${enc('承る 意味')}&form=QBLH`],
    ['duckduckgo', `https://duckduckgo.com/?q=${enc('承る 意味')}&t=h_&ia=web`],
    ['yahoojp', `https://search.yahoo.co.jp/search?p=${enc('承る 意味')}&fr=top_ga1_sa&ei=UTF-8`],
    ['yahoo', `https://search.yahoo.com/search?p=${enc('承る 意味')}`],
    ['brave', `https://search.brave.com/search?q=${enc('承る 意味')}&source=web`],
    ['ecosia', `https://www.ecosia.org/search?method=index&q=${enc('承る 意味')}`],
    ['startpage', `https://www.startpage.com/sp/search?query=${enc('承る 意味')}`],
  ])('%s lookup query → keep', (source, url) => {
    expect(run(url)).toEqual(keep(['承る'], 'meaning', source));
  });

  it('English lookup of Japanese → keep (termLang en)', () => {
    const r = run(`https://www.google.com/search?q=${enc('how to say thank you in japanese')}`);
    expect(r).toMatchObject({ kind: 'keep', terms: ['thank you'], termLang: 'en' });
  });

  it('bare Japanese query → AI candidate', () => {
    expect(run(`https://www.google.com/search?q=${enc('承る')}`)).toEqual({
      kind: 'ai-candidate',
      source: 'google',
      category: 'searchEngine',
      termGuess: '承る',
      query: '承る',
    });
    expect(run(`https://www.google.com/search?q=${enc('渋谷 ラーメン')}`)).toMatchObject({ kind: 'ai-candidate' });
  });

  it('unrelated query → discard', () => {
    expect(run('https://www.google.com/search?q=typescript+generics')).toEqual({ kind: 'discard', reason: 'no-japanese' });
  });

  it('non-search pages of a search engine → discard', () => {
    expect(run('https://www.google.com/maps/place/Shibuya')).toEqual({ kind: 'discard', reason: 'not-a-search' });
    expect(run('https://mail.google.com/mail/u/0/')).toEqual({ kind: 'discard', reason: 'no-rule' });
  });

  it('a disabled search engine → discard (even for lookup queries)', () => {
    const s = S({ sources: { ...defaultSettings().sources, google: false } });
    expect(run(`https://www.google.com/search?q=${enc('承る 意味')}`, '', s)).toEqual({
      kind: 'discard',
      reason: 'source-disabled',
    });
    // other engines unaffected
    expect(run(`https://www.bing.com/search?q=${enc('承る 意味')}`, '', s)).toMatchObject({ kind: 'keep' });
  });
});

describe('dictionary sites', () => {
  it.each([
    ['https://jisho.org/search/%E6%89%BF%E3%82%8B', 'jisho', ['承る']],
    ['https://jisho.org/search/承る', 'jisho', ['承る']],
    ['https://jisho.org/word/%E6%89%BF%E3%82%8B', 'jisho', ['承る']],
    ['https://jisho.org/word/%E8%A1%8C%E3%81%8F-1', 'jisho', ['行く']],
    ['https://jisho.org/search?keyword=%E6%89%BF%E3%82%8B', 'jisho', ['承る']],
    ['https://jisho.org/search/%E6%89%BF%20%23kanji', 'jisho', ['承']],
    ['https://jisho.org/search/%E6%89%BF%E8%AA%8D%20%23kanji', 'jisho', ['承', '認']],
    ['https://jisho.org/search/taberu', 'jisho', ['taberu']],
    ['https://www.weblio.jp/content/%E6%89%BF%E3%82%8B', 'weblio', ['承る']],
    ['https://thesaurus.weblio.jp/content/%E6%89%BF%E3%82%8B', 'weblio', ['承る']],
    ['https://ejje.weblio.jp/content/%E6%89%BF%E3%82%8B', 'weblio-ejje', ['承る']],
    ['https://kotobank.jp/word/%E6%89%BF%E3%82%8B-449866', 'kotobank', ['承る']],
    ['https://kotobank.jp/search?q=%E6%89%BF%E3%82%8B', 'kotobank', ['承る']],
    ['https://dictionary.goo.ne.jp/word/%E6%89%BF%E3%82%8B/', 'goo', ['承る']],
    ['https://dictionary.goo.ne.jp/word/kanji/%E6%89%BF/', 'goo', ['承']],
    ['https://dictionary.goo.ne.jp/srch/all/%E6%89%BF%E3%82%8B/m0u/', 'goo', ['承る']],
    ['https://takoboto.jp/?q=%E6%89%BF%E3%82%8B', 'takoboto', ['承る']],
    ['https://en.wiktionary.org/wiki/%E6%89%BF%E3%82%8B', 'wiktionary', ['承る']],
    ['https://en.wiktionary.org/wiki/%E6%89%BF%E3%82%8B#Japanese', 'wiktionary', ['承る']],
    ['https://ja.wiktionary.org/wiki/%E6%89%BF%E3%82%8B', 'wiktionary', ['承る']],
    ['https://tangorin.com/words?search=%E6%89%BF%E3%82%8B', 'tangorin', ['承る']],
    ['https://jpdb.io/vocabulary/1366620/%E6%89%BF%E3%82%8B/%E3%81%86%E3%81%91%E3%81%9F%E3%81%BE%E3%82%8F%E3%82%8B', 'jpdb', ['承る']],
    ['https://jpdb.io/search?q=%E6%89%BF%E3%82%8B', 'jpdb', ['承る']],
    ['https://eow.alc.co.jp/search?q=%E6%89%BF%E3%82%8B', 'alc', ['承る']],
  ])('%s', (url, source, terms) => {
    expect(run(url)).toEqual(keep(terms, 'meaning', source));
  });

  it('takoboto word pages use the title', () => {
    expect(run('https://takoboto.jp/?w=1366620', '承る - Takoboto')).toEqual(keep(['承る'], 'meaning', 'takoboto'));
  });

  it('massif → usage', () => {
    expect(run('https://massif.la/ja/search?q=%E6%89%BF%E3%82%8B')).toEqual(keep(['承る'], 'usage', 'massif'));
  });

  it.each([
    'https://jisho.org/',
    'https://jisho.org/about',
    'https://en.wiktionary.org/wiki/apple',
    'https://en.wiktionary.org/wiki/Wiktionary:Main_Page',
    'https://ejje.weblio.jp/content/apple',
    'https://www.weblio.jp/',
    'https://kotobank.jp/',
  ])('no term on %s → discard', (url) => {
    expect(run(url)).toMatchObject({ kind: 'discard' });
  });
});

describe('grammar sites → type grammar', () => {
  it.each([
    ['https://bunpro.jp/grammar_points/%E3%81%B0%E3%81%8B%E3%82%8A', 'ばかり | Bunpro', 'bunpro', 'ばかり'],
    ['https://bunpro.jp/grammar_points/bakari', 'ばかり (JLPT N3) | Bunpro', 'bunpro', 'ばかり'],
    [
      'https://jlptsensei.com/learn-japanese-grammar/%E3%81%B0%E3%81%8B%E3%82%8A-bakari-meaning/',
      'JLPT N3 Grammar: ばかり (bakari) Meaning – JLPTsensei.com',
      'jlptsensei',
      'ばかり',
    ],
    ['https://www.tofugu.com/japanese-grammar/bakari/', 'ばかり | Tofugu', 'tofugu', 'ばかり'],
    ['https://imabi.org/the-particle-wa-i/', 'The Particle は I – IMABI', 'imabi', 'は'],
  ])('%s', (url, title, source, term) => {
    expect(run(url, title)).toEqual(keep([term], 'grammar', source));
  });

  it('non-grammar tofugu pages are discarded', () => {
    expect(run('https://www.tofugu.com/travel/shibuya/', '渋谷 | Tofugu')).toMatchObject({ kind: 'discard' });
  });
});

describe('pronunciation sites', () => {
  it('OJAD → pitch', () => {
    expect(run('https://www.gavo.t.u-tokyo.ac.jp/ojad/search/index/word:%E6%89%BF%E3%82%8B')).toEqual(
      keep(['承る'], 'pitch', 'ojad'),
    );
  });
  it('Forvo (ja) → reading', () => {
    expect(run('https://forvo.com/word/%E6%89%BF%E3%82%8B/#ja')).toEqual(keep(['承る'], 'reading', 'forvo'));
  });
  it('Forvo non-Japanese → discard', () => {
    expect(run('https://forvo.com/word/apple/')).toMatchObject({ kind: 'discard' });
  });
});

describe('translation sites (default off)', () => {
  const gt = `https://translate.google.com/?sl=ja&tl=en&text=${enc('承る')}&op=translate`;
  const deepl = `https://www.deepl.com/translator#ja/en/${enc('承る')}`;
  it('are discarded by default', () => {
    expect(run(gt)).toEqual({ kind: 'discard', reason: 'source-disabled' });
    expect(run(deepl)).toEqual({ kind: 'discard', reason: 'source-disabled' });
  });
  const on = S({ sources: { ...defaultSettings().sources, googletranslate: true, deepl: true } });
  it('are kept when enabled', () => {
    expect(run(gt, '', on)).toEqual(keep(['承る'], 'meaning', 'googletranslate'));
    expect(run(deepl, '', on)).toEqual(keep(['承る'], 'meaning', 'deepl'));
    expect(run(`https://www.deepl.com/en/translator#ja/en-us/${enc('承る')}`, '', on)).toEqual(
      keep(['承る'], 'meaning', 'deepl'),
    );
    expect(run(`https://translate.google.co.jp/?sl=en&tl=ja&text=tired&op=translate`, '', on)).toMatchObject({
      kind: 'keep',
      terms: ['tired'],
      termLang: 'en',
    });
  });
  it('long passages and unrelated pairs are discarded', () => {
    const long = '今日はとても良い天気なので公園に散歩に行きましたが、途中で雨が降ってきて大変でした。';
    expect(run(`https://translate.google.com/?sl=ja&tl=en&text=${enc(long)}`, '', on)).toMatchObject({ kind: 'discard' });
    expect(run(`https://translate.google.com/?sl=en&tl=fr&text=hello`, '', on)).toMatchObject({ kind: 'discard' });
  });
});

describe('other pages with Japanese in the title (default off)', () => {
  const url = 'https://news.example.jp/articles/123';
  const title = '渋谷の新しいラーメン店 - Example News';
  it('discarded by default', () => {
    expect(run(url, title)).toEqual({ kind: 'discard', reason: 'no-rule' });
  });
  it('AI candidate when enabled', () => {
    expect(run(url, title, S({ japaneseTitlePages: true }))).toEqual({
      kind: 'ai-candidate',
      source: 'news.example.jp',
      category: 'japaneseTitle',
      termGuess: '渋谷の新しいラーメン店',
    });
  });
  it('pages without Japanese stay discarded', () => {
    expect(run(url, 'Hello world', S({ japaneseTitlePages: true }))).toMatchObject({ kind: 'discard' });
  });
});

describe('custom allow / block lists', () => {
  it('allow list keeps pages from unknown domains', () => {
    const s = S({ allowDomains: ['mydict.example'] });
    expect(run('https://sub.mydict.example/lookup?q=%E6%89%BF%E3%82%8B', '', s)).toEqual({
      kind: 'keep',
      source: 'sub.mydict.example',
      category: 'custom',
      terms: ['承る'],
      lookupType: 'unknown',
      termLang: 'ja',
    });
    expect(run('https://mydict.example/entry/%E6%89%BF%E3%82%8B.html', '', s)).toMatchObject({ terms: ['承る'] });
    expect(run('https://mydict.example/entry/1', '承る — My dict', s)).toMatchObject({ terms: ['承る'] });
  });
  it('block list always wins (over built-ins and allow list)', () => {
    const s = S({ blockDomains: ['jisho.org'], allowDomains: ['jisho.org'] });
    expect(run('https://jisho.org/search/%E6%89%BF%E3%82%8B', '', s)).toEqual({
      kind: 'discard',
      reason: 'blocked-domain',
    });
  });
  it('block list accepts messy input', () => {
    const s = S({ blockDomains: ['https://www.Google.com/'] });
    expect(run(`https://www.google.com/search?q=${enc('承る 意味')}`, '', s)).toMatchObject({ kind: 'discard' });
  });
  it('allow list re-enables a disabled source with generic extraction', () => {
    const s = S({ sources: { ...defaultSettings().sources, jisho: false }, allowDomains: ['jisho.org'] });
    expect(run('https://jisho.org/search/%E6%89%BF%E3%82%8B', '', s)).toMatchObject({ kind: 'keep', terms: ['承る'] });
  });
});

describe('non-web and malformed URLs', () => {
  it.each(['chrome://settings', 'chrome-extension://abc/quiz.html', 'file:///tmp/a.html', 'not a url'])('%s', (url) => {
    expect(run(url)).toMatchObject({ kind: 'discard' });
  });
});
