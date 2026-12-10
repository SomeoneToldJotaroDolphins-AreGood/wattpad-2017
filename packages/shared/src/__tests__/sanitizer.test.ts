import { describe, expect, it } from 'vitest';
import {
  isSponsoredItem,
  makeWorkId,
  parseWorkId,
  rewriteMediaUrl,
  sanitizeHtml,
  sanitizeMediaUrl,
  splitIntoParagraphs,
  stripHtmlToText,
} from '../index.js';

describe('Wattpad chapter HTML fixture', () => {
  const wattpadHtml = `
    <div class="wattpad-promo-banner"><p>Unlock Paid Stories with Coins!</p></div>
    <p data-p-id="p-101" style="text-align: left; color: #333;">
      She pushed open the heavy oak door and stepped into the <i>silent</i> hallway.
    </p>
    <p data-p-id="p-empty"><br></p>
    <p data-p-id="p-102">
      <b>"Wait,"</b> he whispered, glancing at the map.
    </p>
    <div class="ad-container" data-ad-slot="mid-chapter">
      <div class="ad-wrapper"><p>Sponsored Ad Content</p></div>
    </div>
    <p data-p-id="p-103">
      <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA==" data-src="//img.wattpad.com/story_parts/998877.jpg" alt="Old castle map" onclick="steal()" />
    </p>
    <p data-p-id="p-104">&nbsp;   </p>
    <p data-p-id="p-105">The candle flickered out.</p>
  `;

  it('extracts indexed paragraphs, preserves data-p-id, rewrites media, and strips promos/empty spacers', () => {
    const paragraphs = splitIntoParagraphs(wattpadHtml, {
      mediaProxyBase: 'https://relay.example.com/api/media',
      commentCounts: { 'p-101': 14, 'p-102': 0, 'p-105': 3 },
    });

    expect(paragraphs).toHaveLength(4);

    expect(paragraphs[0]).toEqual({
      index: 0,
      paragraphId: 'p-101',
      commentCount: 14,
      html: 'She pushed open the heavy oak door and stepped into the <i>silent</i> hallway.',
    });

    expect(paragraphs[1]).toEqual({
      index: 1,
      paragraphId: 'p-102',
      html: '<b>"Wait,"</b> he whispered, glancing at the map.',
    });

    expect(paragraphs[2]).toEqual({
      index: 2,
      paragraphId: 'p-103',
      html: '<img src="https://relay.example.com/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fstory_parts%2F998877.jpg" alt="Old castle map" />',
    });

    expect(paragraphs[3]).toEqual({
      index: 3,
      paragraphId: 'p-105',
      commentCount: 3,
      html: 'The candle flickered out.',
    });
  });
});

describe('AO3 chapter HTML fixture', () => {
  const ao3Html = `
    <div class="userstuff module" role="article">
      <h3 class="landmark heading" id="work">Chapter Text</h3>
      <p class="reader-opening">Rain lashed against the harbor windows as the <em>last</em> ferry pulled away.</p>
      <blockquote class="letter-shadow">
        <p>Do not return before dawn.<br />— K.</p>
      </blockquote>
      <hr />
      <p>He folded the note twice and slipped it into his coat.<br>The street outside was empty.</p>
    </div>
  `;

  it('strips AO3 landmark heading, preserves formatting/blockquotes/hr, and avoids false-positive class drops', () => {
    const paragraphs = splitIntoParagraphs(ao3Html);

    expect(paragraphs).toHaveLength(4);
    expect(paragraphs[0]?.html).toBe(
      'Rain lashed against the harbor windows as the <em>last</em> ferry pulled away.',
    );
    expect(paragraphs[1]?.html).toBe(
      '<blockquote><p>Do not return before dawn.<br />— K.</p></blockquote>',
    );
    expect(paragraphs[2]?.html).toBe('<hr />');
    expect(paragraphs[3]?.html).toBe(
      'He folded the note twice and slipped it into his coat.<br />The street outside was empty.',
    );
  });

  it('handles div-wrapped and double-br loose prose cleanly', () => {
    const divProse = `
      <div>First paragraph from Google Docs.</div>
      <div>Second paragraph with <strong>bold</strong> text.</div>
      Loose line one<br><br>Loose line two
    `;
    const paragraphs = splitIntoParagraphs(divProse);
    expect(paragraphs.map((p) => p.html)).toEqual([
      'First paragraph from Google Docs.',
      'Second paragraph with <strong>bold</strong> text.',
      'Loose line one',
      'Loose line two',
    ]);
  });

  it('sanitizes AO3 author notes while keeping safe markup', () => {
    const notesHtml = `
      <h3 class="heading landmark">Notes:</h3>
      <p>Thanks to <a href="https://archiveofourown.org/users/beta" style="color:red">my beta reader</a> for <em>everything</em>!</p>
      <script>alert('xss')</script>
    `;
    expect(sanitizeHtml(notesHtml)).toBe(
      '<p>Thanks to my beta reader for <em>everything</em>!</p>',
    );
  });
});

describe('Security, XSS, and malformed HTML resilience', () => {
  it('strips scripts with angle brackets, styles, iframes, comments, and event handlers', () => {
    const hostile = `
      <!-- secret comment -->
      <script>if (1 < 2 && 3 > 0) { alert("xss"); }</script>
      <style>body { display: none; }</style>
      <iframe src="https://evil.example/embed"></iframe>
      <p onclick="evil()" style="font-size:99px">Safe <em>text</em><img src="javascript:alert(1)" onerror="boom()" /></p>
      <p><img src="java&#x09;script:alert(2)" /><img alt="a > b" src="https://img.wattpad.com/ok.png" onload="bad()" /></p>
    `;

    const paragraphs = splitIntoParagraphs(hostile);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]?.html).toBe('Safe <em>text</em>');
    expect(paragraphs[1]?.html).toBe(
      '<img src="https://img.wattpad.com/ok.png" alt="a &gt; b" />',
    );
  });

  it('balances unclosed formatting tags and implicit paragraph closes', () => {
    const malformed = '<p>First <em>unclosed<p>Second <strong>bold';
    const paragraphs = splitIntoParagraphs(malformed);
    expect(paragraphs.map((p) => p.html)).toEqual([
      'First <em>unclosed</em>',
      'Second <strong>bold</strong>',
    ]);
  });

  it('strips HTML to clean decoded plain text', () => {
    expect(
      stripHtmlToText('<p>Tom &amp; Jerry &mdash; <i>Episode 1</i></p><p>Next line</p>'),
    ).toBe('Tom & Jerry — Episode 1\n\nNext line');
    expect(
      stripHtmlToText('<div>Hello</div><div>World</div>'),
    ).toBe('Hello\nWorld');
    expect(
      stripHtmlToText('<script>bad()</script><div class="ad-banner">Buy</div><div>Safe</div>'),
    ).toBe('Safe');
  });

  it('does not duplicate data-p-id onto <hr /> when <hr /> splits a paragraph', () => {
    const paragraphs = splitIntoParagraphs('<p data-p-id="p1">Before<hr />After</p>');
    expect(paragraphs).toEqual([
      { index: 0, paragraphId: 'p1', html: 'Before' },
      { index: 1, html: '<hr />' },
      { index: 2, html: 'After' },
    ]);
  });

  it('decodes literary punctuation and case-sensitive Latin-1 entities', () => {
    expect(
      stripHtmlToText('<p>&laquo;&Eacute;lan &amp; caf&eacute;&raquo; &bull; A&NBSP;B</p>'),
    ).toBe('«Élan & café» • A B');
  });
});

describe('Media URL rewriting, sponsored filter, and WorkId helpers', () => {
  it('outputs direct sanitized image URLs by default, unwraps legacy proxy URLs, and rejects unsafe schemes', () => {
    expect(rewriteMediaUrl('https://img.wattpad.com/cover/123.jpg')).toBe(
      'https://img.wattpad.com/cover/123.jpg',
    );
    expect(sanitizeMediaUrl('//img.wattpad.com/cover/123.jpg')).toBe(
      'https://img.wattpad.com/cover/123.jpg',
    );
    expect(sanitizeMediaUrl('/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.jpg')).toBe(
      'https://img.wattpad.com/a.jpg',
    );
    expect(
      sanitizeMediaUrl(
        'https://old-relay.example/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fb.jpg',
      ),
    ).toBe('https://img.wattpad.com/b.jpg');
    expect(rewriteMediaUrl('//media.archiveofourown.org/pic.png', 'https://r.app/api/media/')).toBe(
      'https://r.app/api/media?url=https%3A%2F%2Fmedia.archiveofourown.org%2Fpic.png',
    );
    expect(
      rewriteMediaUrl(
        '/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.jpg',
        'https://r.app/api/media',
      ),
    ).toBe('https://r.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.jpg');
    expect(sanitizeMediaUrl('java\tscript:alert(1)')).toBeNull();
    expect(rewriteMediaUrl('javascript:alert(1)')).toBeNull();
    expect(rewriteMediaUrl('data:image/png;base64,abc')).toBeNull();
    expect(rewriteMediaUrl('')).toBeNull();
  });

  it('detects sponsored/promoted candidates', () => {
    expect(isSponsoredItem({ isSponsored: true })).toBe(true);
    expect(isSponsoredItem({ tags: ['fantasy', 'Sponsored'] })).toBe(true);
    expect(isSponsoredItem({ title: '[PROMOTED] Try Coins' })).toBe(true);
    expect(isSponsoredItem({ title: 'The Shadow of the Wind', tags: ['fantasy'] })).toBe(false);
  });

  it('builds and parses WorkIds cleanly', () => {
    expect(makeWorkId('wattpad', '12345')).toBe('wp:12345');
    expect(makeWorkId('ao3', '98765')).toBe('ao3:98765');
    expect(parseWorkId('wp:12345')).toEqual({ source: 'wattpad', sourceId: '12345' });
    expect(parseWorkId('ao3:98765')).toEqual({ source: 'ao3', sourceId: '98765' });
    expect(parseWorkId('invalid:1')).toBeNull();
  });
});
