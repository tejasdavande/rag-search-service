import { parseHtmlDocument } from './html-document';
import { parseMarkdownDocument } from './markdown-document';

function page(head: string, body: string): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

describe('parseHtmlDocument', () => {
  it('turns headings, paragraphs, lists and code into markdown', () => {
    const doc = parseHtmlDocument(
      page(
        '',
        '<h1>Deploy guide</h1><p>Ship <code>api_server</code> with <strong>care</strong>.</p>' +
          '<h2>Steps</h2><ol><li>build</li><li>push</li></ol>' +
          '<pre><code class="language-sh">docker build .</code></pre>'
      )
    );

    expect(doc).toEqual({
      title: 'Deploy guide',
      body: [
        '# Deploy guide',
        '',
        'Ship `api_server` with **care**.',
        '',
        '## Steps',
        '',
        '1.  build',
        '2.  push',
        '',
        '```sh',
        'docker build .',
        '```',
      ].join('\n'),
    });
  });

  it('reads only <main> when there is one, keeping the header inside it', () => {
    const doc = parseHtmlDocument(
      page(
        '',
        '<header><a href="/">Acme</a></header><nav><a href="/x">Docs</a></nav>' +
          '<main><article><header><h1>Guide</h1></header><p>Body text.</p></article></main>' +
          '<footer>Copyright Acme</footer>'
      )
    );

    expect(doc.body).toBe('# Guide\n\nBody text.');
  });

  it('falls back to <article>, then to the body without the page header and footer', () => {
    expect(parseHtmlDocument(page('', '<div>Menu</div><article>Story</article>')).body).toBe(
      'Story'
    );
    expect(
      parseHtmlDocument(page('', '<header>Site</header><p>Text</p><footer>Legal</footer>')).body
    ).toBe('Text');
  });

  it('drops scripts, styles, navigation, asides and forms', () => {
    const doc = parseHtmlDocument(
      page(
        '<style>p { color: red }</style>',
        '<p>Kept.</p><script>track()</script><noscript>Enable js</noscript><nav>Links</nav>' +
          '<aside>Related</aside><form><label>Email</label></form><svg><text>logo</text></svg>'
      )
    );

    expect(doc.body).toBe('Kept.');
  });

  it('takes the title from the h1, then from <title>', () => {
    expect(parseHtmlDocument(page('<title> Docs | Acme </title>', '<h1>Install</h1>')).title).toBe(
      'Install'
    );
    expect(parseHtmlDocument(page('<title>Docs  |\n Acme</title>', '<p>x</p>')).title).toBe(
      'Docs | Acme'
    );
    expect(parseHtmlDocument(page('', '<p>x</p>')).title).toBeUndefined();
  });

  it('leaves underscores and stars in words alone', () => {
    expect(parseHtmlDocument(page('', '<p>set api_key and 2*3</p>')).body).toBe(
      'set api_key and 2*3'
    );
  });

  it('escapes text that would otherwise read as markdown structure', () => {
    const doc = parseHtmlDocument(
      page('', '<p># of keys</p><p>- not a list</p><p>1. not ordered</p><p>```</p>')
    );

    expect(doc.body).toBe('\\# of keys\n\n\\- not a list\n\n1\\. not ordered\n\n\\```');
    expect(parseMarkdownDocument(doc.body).title).toBeUndefined();
  });

  it('keeps tables as markdown tables, first row as the header', () => {
    const doc = parseHtmlDocument(
      page(
        '',
        '<p>Limits:</p><table><thead><tr><th>Header</th><th>Meaning</th></tr></thead><tbody>' +
          '<tr><td>X-RateLimit-Remaining</td><td>requests\n left</td></tr>' +
          '<tr><td>Retry-After</td><td>seconds | to wait</td></tr></tbody></table><p>After.</p>'
      )
    );

    expect(doc.body).toBe(
      [
        'Limits:',
        '',
        '| Header | Meaning |',
        '| --- | --- |',
        '| X-RateLimit-Remaining | requests left |',
        '| Retry-After | seconds \\| to wait |',
        '',
        'After.',
      ].join('\n')
    );
  });

  it('treats the first row as the header in a table without thead', () => {
    const table = '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>';

    expect(parseHtmlDocument(page('', table)).body).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');
  });

  it('returns an empty body for a page without text', () => {
    expect(parseHtmlDocument(page('', '<script>x()</script>')).body).toBe('');
  });
});
