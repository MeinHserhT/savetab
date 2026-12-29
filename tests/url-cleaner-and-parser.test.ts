import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTrackingUrl,
  isLikelyTruncatedUrl,
  isTrackingQueryParam,
  isUrlLikeLabel,
  stripTrailingUrlPunctuation,
} from '../lib/url-cleaner';
import {
  MAX_DROP_FILE_BYTES,
  parseTabFlowBackupJson,
  parseTabGroupFromTextOrHtml,
} from '../lib/tab-group-drop';
import {
  isPlaceholderLikeTitle,
  normalizeLinkUrlKey,
} from '../lib/kanban-rules';

const FACEBOOK_SAMPLE_PARAGRAPH = `1. Anthropic — Hướng dẫn tương tác về kỹ thuật viết prompt.
[https://github.com/anthro.../prompt-eng-interactive-tutorial](https://github.com/anthropics/prompt-eng-interactive-tutorial?fbclid=IwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH2o_XYaUJoHOVhLNSwu8qIt4MimpEYFqdSrmErgPEHj3hZ308M4_CkKwAjxn_aem_zFh3ol2knY2_OwG1jWk35w)
2. Anthropic — Các khóa học để học cách làm việc với Claude.
[https://github.com/anthropics/courses](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fanthropics%2Fcourses%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABHzclExzJe7sqVqfVjIflJVSV68Nd-QlgkwwtkPWXDi4S3EJYaBLIO1ihyTnP_aem_JPwZ13kxpUngyCMC9bisTg&h=AUDnvAU16wQKZ9m7HUQaFhkywzKeAKqd6QAtr9AliTBS5pYJoIovkXGcYsPlEsY2Vnbey8yVPmgxaROfoUJrydiMIwf0wNjxp2BLwAT_Hsu2x9r1Do2fb-MKgzKzRhh6XEdp7kahsQWwyPBtIRxVpGwYzQkvMQ&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
3. Anthropic Cookbook — Các ví dụ thực tế và mã có thể tái sử dụng.
[https://github.com/anthropics/claude-cookbooks](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fanthropics%2Fclaude-cookbooks%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH4DzbplVsDXjfOy9oypvKgatdmfrtRNGgbGFz71fRxdSYEstGaty7oJopY-z_aem_DrNEYXPf-ilAj1YxfYfTog&h=AUDHezcwVVsxe-P0Jfmp3mT5YUBFUhMK4jdSKYOSJOpyf3H7Ppca28S4n1k3Xm7QQjja80rLnsPythNgwxK8735XYapg51usEksv_luDii_eP3c_ydyIG_PK1zbBy0oBGsJ6sD_ogK12wdDAseAeFz3BphM1mA&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
4. OpenAI Cookbook — Học cách tích hợp các mô hình AI vào những dự án thực tế.
[https://github.com/openai/openai-cookbook](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fopenai%2Fopenai-cookbook%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH6mKpaeJvnJy7mOHp6Qb3FdWCTTv1h7tfLpOQQFc7sF_HI74No7cIVjJ7_31_aem_HNN0Lnpf8UNoKZh47xbvSQ&h=AUAhkpfUnJLUcy8-hjvj1fvgbI6ApdPohogNXgAnzZNQjm_7nLjV-0DPLnPD3y-ha2DrtUAXZZ3GFJK4VScLdalzNyejZe0owQt4-csOD9WtwHpkLzc26Ct_QNEf2jDvCWPXF7kWcaSyVNzlxiJydMXzk4ahWQ&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
5. Prompt Engineering Guide — Một hướng dẫn toàn diện về kỹ thuật viết prompt.
[https://github.com/dair-ai/Prompt-Engineering-Guide](https://github.com/dair-ai/Prompt-Engineering-Guide?fbclid=IwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH02RGcr9Ph3Pl2l1hDtuBOb3IVwlpy3Oeqa7ikM8CzAFBsuOn_kD18R6bTMG_aem_XJlvABGsW-dP73zxBE1ZtA)
6. Microsoft — Khóa học về trí tuệ nhân tạo tạo sinh với 21 bài học.
[https://github.com/microsoft/generative-ai-for-beginners](https://github.com/microsoft/generative-ai-for-beginners?fbclid=IwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH2o_XYaUJoHOVhLNSwu8qIt4MimpEYFqdSrmErgPEHj3hZ308M4_CkKwAjxn_aem_zFh3ol2knY2_OwG1jWk35w)
7. Google — Các bài tập thực hành về AI tạo sinh.
[https://github.com/GoogleCloudPlatform/generative-ai](https://github.com/GoogleCloudPlatform/generative-ai?fbclid=IwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABHzvlGS3Vf65cErE5srMhiqMqklaCO8VY5lZdR7UaBYPegJaYLQPzLGKg9xxV_aem_OEzCVxZtDkn3m3PNU6c22A)
8. Claude Academy — Chương trình đào tạo chính thức của Anthropic về Claude, Claude Code, API và MCP.
[https://academy.claude.com/](https://l.facebook.com/l.php?u=https%3A%2F%2Facademy.claude.com%2F%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH_NY5KO6VyM1g0B703MmB6oWAfGHlKfj36kjagRBm1O6S_plu3BPpV0jAeFQ_aem_oh6S9sHjM5DobAngSAPD7Q&h=AUAWGo2i7Plnr21gpi_0eCDtnU5KZOYAV7jbjnDgVcA7xLiW0hGCgvZl427AVTzv9x5RLC6KRTG8ugDZT_ioU3e4p0Xp84dyFBwsDay_YlhjQjwQaomVPfJxRuva0OVXuwXixpfO7R4jSOoO9zfgMXYx6ccSfw&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
9. Microsoft — Khóa học về các tác nhân trí tuệ nhân tạo.
[https://github.com/microsoft/ai-agents-for-beginners](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fmicrosoft%2Fai-agents-for-beginners%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH_NY5KO6VyM1g0B703MmB6oWAfGHlKfj36kjagRBm1O6S_plu3BPpV0jAeFQ_aem_oh6S9sHjM5DobAngSAPD7Q&h=AUBz2TEDa8bGxJB1Rc7QRZxY9cNTEP5l_-ASCppGtbJlH6go-uHjzOVKvCcXb5XhdzFCquwpLQowEzR51BLr5V1MZWZ25bJDDCp8BwOp3rIyDkzwvr-dEjClR-w6zx-wbrDb6PJcFt2LMOhbjnYWPHnSSCcsCw&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
10. Hugging Face — Khóa học toàn diện về tạo tác nhân.
[https://github.com/huggingface/agents-course](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fhuggingface%2Fagents-course%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH_NY5KO6VyM1g0B703MmB6oWAfGHlKfj36kjagRBm1O6S_plu3BPpV0jAeFQ_aem_oh6S9sHjM5DobAngSAPD7Q&h=AUC5Z2gS4IXKxLnGJABHQKiIypG7Nlgj838eHsgmuRUa81uxel_2XCWRb74Mam4POqO9T35s_hBiMzysxfjTcAyOY2Oj315EAw_JtIbEXXXELMwzZzXPmKjNJUdPpjinyW1c8ei_zy0jEeuubaMYKIe0jVwdBA&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
11. CrewAI — Tạo các nhóm tác nhân làm việc phối hợp với nhau.
[https://github.com/microsoft/autogen](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fmicrosoft%2Fautogen%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH_NY5KO6VyM1g0B703MmB6oWAfGHlKfj36kjagRBm1O6S_plu3BPpV0jAeFQ_aem_oh6S9sHjM5DobAngSAPD7Q&h=AUD4ix8Xd1uhyKdNZALOaiTTRP9cXdjYGQ0ntGFwFeyC0PHGmr3DGWtl9n8pz91lD5LjXW9JFiKw5k5iLJnspmQVuQJ8kt-NjfEcelcbzJdp05zU7XKi3cLQ8ufJY-VvqcVST4LCkl-FoAs2URbdIaYcymuN5Q&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)
12. Microsoft AutoGen — Học cách kết nối nhiều tác nhân.
[https://github.com/microsoft/autogen](https://github.com/microsoft/autogen?fbclid=IwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH8Wlxd4632EKOnP5PvzXhsr_BrBEZ-6DvV6bA23ZD2YuimlaUTTe-CAfVVpC_aem_c1TjuwvgCKDfnEB2Y5F1-w)
13. Awesome LLM Apps — Một bộ sưu tập khổng lồ các dự án thực tế sử dụng AI.
[https://github.com/Shubhamsaboo/awesome-llm-apps](https://github.com/Shubhamsaboo/awesome-llm-apps?fbclid=IwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABHzUyU22k6wqj-xiKGiSdB5zpRxD_XpskcpH1PVRpr1LeEizZyYiR-Frf68MU_aem_14rfxeWUDOlrq0kdIPvy4g)
14. Andrej Karpathy, cựu giám đốc AI của Tesla — Học cách xây dựng mạng nơ-ron từ đầu.
[https://github.com/karpathy/nn-zero-to-hero](https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fkarpathy%2Fnn-zero-to-hero%3Ffbclid%3DIwZXh0bgNhZW0CMTAAcGRvZgVicmlkETFKbUJGcURDaERUcGFmeThBc3J0YwZhcHBfaWQQMjIyMDM5MTc4ODIwMDg5MgABH_NY5KO6VyM1g0B703MmB6oWAfGHlKfj36kjagRBm1O6S_plu3BPpV0jAeFQ_aem_oh6S9sHjM5DobAngSAPD7Q&h=AUBokbkxvfdN0Jh0oGBZKmEceJMNYtD_JIykYLPgnYvn2B_Oy_KU6T-Qa9CxektGoGo_UjsSbGJj8a8vpGOayzuWv-LHeQX-A0blnzF1IOgafxfeup84fl-dJu2aFWjy-Ip4YQntdEtYMKjCqER7G34ibM2wog&__tn__=R]-R&c[0]=AUAD3LSYwr1tpvuz6xzWZxzWXPHKex8EU7lEuIDqHb5RTmkFCF1C6_pmi5pMfkRFjCnXYRhdpNnGHADkt1XvtGH8bT4u4JS3MhWy7s3QjALvg02qnYtJvZrBQqoSVbC8KHVAAe1nYBK0gK6hHGHYLe80wPotbBgeA48z7ZiEbeSXtlo)`;

describe('cleanTrackingUrl & redirect unwrapping', () => {
  it('unwraps Facebook, Google, YouTube, Outlook SafeLinks, Reddit, and multi-hop redirects', () => {
    const fb = cleanTrackingUrl(
      'https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fanthropics%2Fcourses%3Ffbclid%3Dabc123&h=xyz&__tn__=R]-R&c[0]=AUAD'
    );
    assert.equal(fb.url, 'https://github.com/anthropics/courses');
    assert.equal(fb.changed, true);
    assert.deepEqual(fb.unwrappedFrom, ['l.facebook.com']);
    assert.deepEqual(fb.removedParams, ['fbclid']);

    const google = cleanTrackingUrl(
      'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fdocs%3Fgclid%3D999%26tab%3Dapi&sa=D'
    );
    assert.equal(google.url, 'https://example.com/docs?tab=api');
    assert.deepEqual(google.unwrappedFrom, ['www.google.com']);
    assert.deepEqual(google.removedParams, ['gclid']);

    const yt = cleanTrackingUrl(
      'https://www.youtube.com/redirect?q=https%3A%2F%2Fopenai.com%2F%3Futm_source%3Dyt&redir_token=abc'
    );
    assert.equal(yt.url, 'https://openai.com/');
    assert.deepEqual(yt.unwrappedFrom, ['www.youtube.com']);

    const safelink = cleanTrackingUrl(
      'https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fl.facebook.com%2Fl.php%3Fu%3Dhttps%253A%252F%252Fexample.org%252Fpage%253Ffbclid%253D1&data=foo'
    );
    assert.equal(safelink.url, 'https://example.org/page');
    assert.deepEqual(safelink.unwrappedFrom, [
      'nam12.safelinks.protection.outlook.com',
      'l.facebook.com',
    ]);
    assert.deepEqual(safelink.removedParams, ['fbclid']);

    const reddit = cleanTrackingUrl(
      'https://out.reddit.com/?url=https%3A%2F%2Fdocs.rs%2Fserde%3Futm_medium%3Dsocial'
    );
    assert.equal(reddit.url, 'https://docs.rs/serde');
  });

  it('never unwraps unsafe redirect targets like javascript: or data:', () => {
    const jsTarget = cleanTrackingUrl(
      'https://l.facebook.com/l.php?u=javascript%3Aalert(1)'
    );
    assert.equal(jsTarget.url.startsWith('https://l.facebook.com/l.php'), true);
    assert.deepEqual(jsTarget.unwrappedFrom, []);

    const dataTarget = cleanTrackingUrl(
      'https://www.google.com/url?q=data%3Atext%2Fhtml%2C%3Cscript%3E'
    );
    assert.equal(dataTarget.url.startsWith('https://www.google.com/url'), true);
  });

  it('applies domain-aware tracking parameter rules safely', () => {
    // fbid is preserved on Facebook photos but stripped on non-Facebook sites
    const fbPhoto = cleanTrackingUrl(
      'https://www.facebook.com/photo/?fbid=123456789&set=a.111&fbclid=junk'
    );
    assert.equal(
      fbPhoto.url,
      'https://www.facebook.com/photo/?fbid=123456789&set=a.111'
    );
    assert.deepEqual(fbPhoto.removedParams, ['fbclid']);

    const nonFbWithFbid = cleanTrackingUrl(
      'https://example.com/article?id=42&fbid=tracking123&gclid=ad99'
    );
    assert.equal(nonFbWithFbid.url, 'https://example.com/article?id=42');
    assert.deepEqual(nonFbWithFbid.removedParams, ['fbid', 'gclid']);

    // YouTube preserves ?v and ?t timestamp while stripping si/feature/pp/ab_channel
    const ytWatch = cleanTrackingUrl(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=share123&feature=youtu.be&pp=ygU'
    );
    assert.equal(
      ytWatch.url,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'
    );

    // X/Twitter strips ?s and ?t share tokens
    const tweet = cleanTrackingUrl(
      'https://x.com/karpathy/status/123456?s=20&t=abcdef'
    );
    assert.equal(tweet.url, 'https://x.com/karpathy/status/123456');

    // WordPress search ?s= is preserved on non-X domains
    const wpSearch = cleanTrackingUrl('https://blog.example.com/?s=prompts');
    assert.equal(wpSearch.url, 'https://blog.example.com/?s=prompts');
    assert.equal(wpSearch.changed, false);

    assert.equal(isTrackingQueryParam('fbid', 'facebook.com'), false);
    assert.equal(isTrackingQueryParam('fbid', 'github.com'), true);
  });

  it('detects ellipsis-truncated URLs without rejecting GitHub compare URLs', () => {
    assert.equal(
      isLikelyTruncatedUrl(
        'https://github.com/anthro.../prompt-eng-interactive-tutorial'
      ),
      true
    );
    assert.equal(
      isLikelyTruncatedUrl('https://example.com/very-long-article-slug...'),
      true
    );
    assert.equal(
      isLikelyTruncatedUrl('https://example.com/article\u2026'),
      true
    );
    assert.equal(
      isLikelyTruncatedUrl('https://github.com/org/repo/compare/v1.0.0...v2.0.0'),
      false
    );
    assert.equal(
      stripTrailingUrlPunctuation('https://example.com/guide.'),
      'https://example.com/guide'
    );
    assert.equal(
      stripTrailingUrlPunctuation('https://example.com/long-slug...'),
      'https://example.com/long-slug...'
    );
  });

  it('recognizes URL-like labels as placeholder titles', () => {
    assert.equal(
      isUrlLikeLabel(
        'https://github.com/anthro.../prompt-eng-interactive-tutorial'
      ),
      true
    );
    assert.equal(isUrlLikeLabel('github.com/anthropics/courses'), true);
    assert.equal(isUrlLikeLabel('Anthropic Courses'), false);
    assert.equal(
      isPlaceholderLikeTitle(
        'https://github.com/anthro.../prompt-eng-interactive-tutorial',
        'github.com'
      ),
      true
    );
  });

  it('matches unwrapped Facebook redirect URLs in normalizeLinkUrlKey', () => {
    const wrapped = normalizeLinkUrlKey(
      'https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fanthropics%2Fcourses%3Ffbclid%3Dabc&h=123'
    );
    const clean = normalizeLinkUrlKey('https://github.com/anthropics/courses');
    assert.equal(wrapped, clean);
    assert.equal(wrapped, 'github.com/anthropics/courses');
  });
});

describe('parseTabGroupFromTextOrHtml paragraph extraction', () => {
  it('extracts and cleans all 13 unique links from the 14-item Facebook sample paragraph', () => {
    const parsed = parseTabGroupFromTextOrHtml(FACEBOOK_SAMPLE_PARAGRAPH);

    const expectedUrls = [
      'https://github.com/anthropics/prompt-eng-interactive-tutorial',
      'https://github.com/anthropics/courses',
      'https://github.com/anthropics/claude-cookbooks',
      'https://github.com/openai/openai-cookbook',
      'https://github.com/dair-ai/Prompt-Engineering-Guide',
      'https://github.com/microsoft/generative-ai-for-beginners',
      'https://github.com/GoogleCloudPlatform/generative-ai',
      'https://academy.claude.com/',
      'https://github.com/microsoft/ai-agents-for-beginners',
      'https://github.com/huggingface/agents-course',
      'https://github.com/microsoft/autogen',
      'https://github.com/Shubhamsaboo/awesome-llm-apps',
      'https://github.com/karpathy/nn-zero-to-hero',
    ];

    assert.deepEqual(
      parsed.tabs.map((tab) => tab.url),
      expectedUrls
    );
    assert.equal(parsed.duplicateInInputCount, 1);
    assert.equal(parsed.skippedTruncatedCount, 0);
    assert.equal(parsed.isStructuredBookmark, false);

    // Every item in the sample was cleaned and has no prose/URL-like title so TabCard auto-scrapes metadata.
    for (const tab of parsed.tabs) {
      assert.equal(tab.title, undefined);
      assert.equal(tab.wasCleaned, true);
      assert.equal(tab.url.includes('fbclid'), false);
      assert.equal(tab.url.includes('l.facebook.com'), false);
    }

    // Spot-check redirect unwrap metadata on item 2
    assert.deepEqual(parsed.tabs[1].unwrappedFrom, ['l.facebook.com']);
    assert.deepEqual(parsed.tabs[1].removedParams, ['fbclid']);
  });

  it('preserves raw URLs when cleanUrls is toggled off while still deduplicating', () => {
    const parsed = parseTabGroupFromTextOrHtml(
      FACEBOOK_SAMPLE_PARAGRAPH,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { cleanUrls: false }
    );

    assert.equal(parsed.tabs.length, 13);
    assert.equal(parsed.duplicateInInputCount, 1);
    assert.equal(parsed.tabs[0].url.includes('fbclid='), true);
    assert.equal(parsed.tabs[1].url.startsWith('https://l.facebook.com/l.php'), true);
    assert.equal(parsed.tabs[0].wasCleaned, undefined);
  });

  it('prevents truncated plain-text URLs from colliding with rich HTML <a href> targets', () => {
    const rawText =
      '1. Anthropic — Prompt guide\nhttps://github.com/anthro.../prompt-eng-interactive-tutorial';
    const rawHtml =
      '<div>1. Anthropic — Prompt guide<br><a href="https://l.facebook.com/l.php?u=https%3A%2F%2Fgithub.com%2Fanthropics%2Fprompt-eng-interactive-tutorial%3Ffbclid%3Dabc&amp;h=xyz">https://github.com/anthro.../prompt-eng-interactive-tutorial</a></div>';

    const parsed = parseTabGroupFromTextOrHtml(rawText, rawHtml);
    assert.deepEqual(
      parsed.tabs.map((tab) => tab.url),
      ['https://github.com/anthropics/prompt-eng-interactive-tutorial']
    );
    assert.equal(parsed.tabs[0].title, undefined);
    assert.equal(parsed.skippedTruncatedCount, 0);
  });

  it('skips and counts plain-text truncated URLs when no full href exists', () => {
    const plainOnly =
      'Check https://github.com/anthro.../prompt-eng-interactive-tutorial and https://academy.claude.com/?gclid=777.';
    const parsed = parseTabGroupFromTextOrHtml(plainOnly);

    assert.deepEqual(
      parsed.tabs.map((tab) => tab.url),
      ['https://academy.claude.com/']
    );
    assert.equal(parsed.skippedTruncatedCount, 1);
    assert.equal(parsed.tabs[0].title, undefined);
  });

  it('ignores surrounding prose on single-URL lines and extracts URLs from headings', () => {
    const prose = `## Recommended Reading: https://docs.anthropic.com/en/docs?utm_source=newsletter
Check out OpenAI Cookbook at https://github.com/openai/openai-cookbook?gclid=123, really useful!`;
    const parsed = parseTabGroupFromTextOrHtml(prose);

    assert.deepEqual(
      parsed.tabs.map((tab) => tab.url),
      [
        'https://docs.anthropic.com/en/docs',
        'https://github.com/openai/openai-cookbook',
      ]
    );
    assert.equal(parsed.tabs[0].title, undefined);
    assert.equal(parsed.tabs[1].title, undefined);
  });

  it('preserves folder names and explicit titles for Netscape bookmarks.html', () => {
    const bookmarksHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1700000000">AI Docs</H3>
  <DL><p>
    <DT><A HREF="https://github.com/anthropics/courses?fbclid=xyz" ADD_DATE="1700000001">Anthropic Official Courses</A>
    <DT><A HREF="https://academy.claude.com/" ADD_DATE="1700000002">https://academy.claude.com/</A>
  </DL><p>
</DL><p>`;

    const parsed = parseTabGroupFromTextOrHtml(bookmarksHtml, bookmarksHtml);
    assert.equal(parsed.isStructuredBookmark, true);
    assert.equal(parsed.groupName, 'AI Docs');
    assert.equal(parsed.tabs.length, 2);
    assert.equal(parsed.tabs[0].url, 'https://github.com/anthropics/courses');
    assert.equal(parsed.tabs[0].title, 'Anthropic Official Courses');
    // Even in bookmarks.html, a raw URL used as anchor text is ignored so TabCard scrapes the real title.
    assert.equal(parsed.tabs[1].title, undefined);
  });

  it('handles 60KB+ adversarial Markdown and unclosed HTML bookmark payloads in linear time without breaking valid imports', () => {
    const adversarialCases: Array<{ name: string; text: string; html?: string }> = [
      {
        name: 'unclosed markdown URL',
        text: `[a](https://${'a'.repeat(65000)}`,
      },
      {
        name: 'repeated markdown open brackets',
        text: `${'[a'.repeat(32000)}](https://example.com`,
      },
      {
        name: 'unclosed <a attributes',
        text: '',
        html: '<a '.repeat(22000),
      },
      {
        name: 'unclosed <a> tags',
        text: '',
        html: '<a>'.repeat(22000),
      },
      {
        name: 'repeated <dl> without <dt>',
        text: '',
        html: '<dl>'.repeat(16000),
      },
      {
        name: 'unclosed <h3 attributes',
        text: '',
        html: '<h3 '.repeat(16000),
      },
      {
        name: 'repeated angle brackets',
        text: '',
        html: '<'.repeat(65000),
      },
    ];

    for (const { name, text, html } of adversarialCases) {
      const payloadSize = text.length + (html?.length ?? 0);
      assert.ok(payloadSize >= 60_000, `${name} payload must be >= 60KB`);
      const started = performance.now();
      parseTabGroupFromTextOrHtml(text, html);
      const elapsedMs = performance.now() - started;
      assert.ok(
        elapsedMs < 100,
        `${name} took ${elapsedMs.toFixed(1)}ms (expected < 100ms)`
      );
    }

    // Valid Chrome/Edge bookmark with a >4KB inline base64 ICON attribute and nested heading/anchor forms still parse.
    const bigIcon = `data:image/png;base64,${'A'.repeat(5000)}`;
    const validBookmarks = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1700000000">Chrome Export</H3>
  <DL><p>
    <DT><A HREF="https://example.com/docs" ADD_DATE="1700000001" ICON="${bigIcon}">Docs Home</A>
    <DT><H2><A HREF="https://example.com/nested">Nested Heading Link</A></H2>
    <DT><A HREF="https://example.com/card"><h3>Card Wrapped Heading</h3></A>
  </DL><p>
</DL><p>`;

    const parsed = parseTabGroupFromTextOrHtml(validBookmarks, validBookmarks);
    assert.equal(parsed.isStructuredBookmark, true);
    assert.equal(parsed.groupName, 'Chrome Export');
    assert.deepEqual(
      parsed.tabs.map((tab) => [tab.url, tab.title]),
      [
        ['https://example.com/docs', 'Docs Home'],
        ['https://example.com/nested', 'Nested Heading Link'],
        ['https://example.com/card', 'Card Wrapped Heading'],
      ]
    );
  });

  it('preserves Markdown titles, OneTab url | Title, rich HTML anchor titles, 3-level nested bookmarks, and Firefox DD/TAGS/JSON uri', () => {
    // Markdown + OneTab
    const mdAndOneTab = `
- [Next.js App Router Docs](https://nextjs.org/docs)
- [Click here](https://example.com/generic-label)
https://react.dev/reference | React Reference Documentation
`;
    const parsedText = parseTabGroupFromTextOrHtml(mdAndOneTab);
    assert.deepEqual(
      parsedText.tabs.map((t) => [t.url, t.title]),
      [
        ['https://nextjs.org/docs', 'Next.js App Router Docs'],
        ['https://example.com/generic-label', undefined],
        ['https://react.dev/reference', 'React Reference Documentation'],
      ]
    );

    // Rich HTML non-bookmark copy preserves meaningful anchor label while dropping generic/URL labels
    const richHtml = `<p>Read <a href="https://web.dev/vitals">Core Web Vitals Guide</a> and <a href="https://example.org/x">Read more</a></p>`;
    const parsedRich = parseTabGroupFromTextOrHtml('', richHtml);
    assert.deepEqual(
      parsedRich.tabs.map((t) => [t.url, t.title]),
      [
        ['https://web.dev/vitals', 'Core Web Vitals Guide'],
        ['https://example.org/x', undefined],
      ]
    );

    // 3-level nested Netscape bookmarks.html with Firefox TAGS and <DD> description
    const nestedHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>Bookmarks Bar</H3>
  <DL><p>
    <DT><H3>Engineering</H3>
    <DL><p>
      <DT><H3>Frontend</H3>
      <DL><p>
        <DT><H3>React</H3>
        <DL><p>
          <DT><A HREF="https://react.dev/" TAGS="ui, hooks">React Official</A>
          <DD>Core library documentation
        </DL><p>
      </DL><p>
    </DL><p>
  </DL><p>
</DL><p>`;
    const parsedNested = parseTabGroupFromTextOrHtml(nestedHtml, nestedHtml);
    assert.ok(parsedNested.groups && parsedNested.groups.length === 3);
    const [eng, fe, react] = parsedNested.groups;
    assert.equal(eng.groupName, 'Engineering');
    assert.equal(eng.parentTempId, null);
    assert.equal(fe.groupName, 'Frontend');
    assert.equal(fe.parentTempId, eng.tempId);
    assert.equal(react.groupName, 'React');
    assert.equal(react.parentTempId, fe.tempId);
    assert.equal(react.tabs[0].title, 'React Official');
    assert.deepEqual(react.tabs[0].tags, ['ui', 'hooks']);
    assert.equal(react.tabs[0].description, 'Core library documentation');

    // Firefox JSON bookmark backup (`uri` + comma-separated `tags` + nested children)
    const firefoxJson = JSON.stringify({
      guid: 'root________',
      title: '',
      children: [
        {
          guid: 'toolbar_____',
          title: 'Bookmarks Toolbar',
          children: [
            {
              title: 'Research',
              children: [
                {
                  title: 'Attention Paper',
                  uri: 'https://arxiv.org/pdf/1706.03762.pdf',
                  tags: 'ai, transformers',
                },
              ],
            },
          ],
        },
      ],
    });
    const parsedFf = parseTabGroupFromTextOrHtml(firefoxJson);
    assert.equal(parsedFf.tabs.length, 1);
    assert.equal(parsedFf.tabs[0].url, 'https://arxiv.org/pdf/1706.03762.pdf');
    assert.equal(parsedFf.tabs[0].title, 'Attention Paper');
    assert.deepEqual(parsedFf.tabs[0].tags, ['ai', 'transformers']);
  });

  it('preserves trailing !, ., ... and ) on structured JSON/HTML URLs while stripping double dots in prose', () => {
    // Prose trailing punctuation keeps `...` (ellipsis) for truncation checks, strips `..`
    assert.equal(
      stripTrailingUrlPunctuation('https://example.com/path..'),
      'https://example.com/path'
    );
    assert.equal(
      stripTrailingUrlPunctuation('https://example.com/path...'),
      'https://example.com/path...'
    );

    // Structured JSON backup preserves URLs ending in !, ., ...
    const backup = parseTabFlowBackupJson(
      JSON.stringify({
        folders: [{ id: 'f1', name: 'Docs', parent_id: null, order_index: 0 }],
        links: [
          { id: 'l1', folder_id: 'f1', url: 'https://en.wikipedia.org/wiki/Yahoo!', title: 'Yahoo!' },
          { id: 'l2', folder_id: 'f1', url: 'https://example.com/releases/v1.0...', title: 'Range' },
          {
            id: 'l3',
            folder_id: 'f1',
            url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
            title: 'Rust',
          },
        ],
      })
    );
    assert.ok(backup);
    assert.deepEqual(
      backup.links.map((l) => l.url),
      [
        'https://en.wikipedia.org/wiki/Yahoo!',
        'https://example.com/releases/v1.0...',
        'https://en.wikipedia.org/wiki/Rust_(programming_language)',
      ]
    );

    // Structured HTML <a href> preserves trailing !
    const htmlParsed = parseTabGroupFromTextOrHtml(
      '',
      '<a href="https://en.wikipedia.org/wiki/Yahoo!">Yahoo!</a>'
    );
    assert.equal(htmlParsed.tabs.length, 1);
    assert.equal(htmlParsed.tabs[0].url, 'https://en.wikipedia.org/wiki/Yahoo!');
  });

  it('handles escaped Markdown brackets, OneTab pipe-separated URLs, extraTextTabs on multi-group HTML, 4-level ghost folders, and 15MB limit', () => {
    assert.equal(MAX_DROP_FILE_BYTES, 15 * 1024 * 1024);

    // Escaped brackets in Markdown link title
    const mdParsed = parseTabGroupFromTextOrHtml(
      '- [Spec \\[v2\\] Guide](https://example.com/spec-v2)'
    );
    assert.equal(mdParsed.tabs.length, 1);
    assert.equal(mdParsed.tabs[0].url, 'https://example.com/spec-v2');
    assert.equal(mdParsed.tabs[0].title, 'Spec [v2] Guide');

    // Pipe-separated two URLs must keep BOTH URLs (not treat 2nd URL as title)
    const pipeParsed = parseTabGroupFromTextOrHtml('https://a.example/one | https://b.example/two');
    assert.deepEqual(
      pipeParsed.tabs.map((t) => t.url),
      ['https://a.example/one', 'https://b.example/two']
    );

    // Multi-group HTML drop combined with an extra plain-text URL keeps the extra tab
    const multiHtml = `
      <DL><p>
        <DT><H3>Group A</H3><DL><p><DT><A HREF="https://a.example/1">A1</A></DL><p>
        <DT><H3>Group B</H3><DL><p><DT><A HREF="https://b.example/1">B1</A></DL><p>
      </DL><p>`;
    const mergedDrop = parseTabGroupFromTextOrHtml('https://extra.example/loose', multiHtml);
    assert.ok(mergedDrop.tabs.some((t) => t.url === 'https://extra.example/loose'));

    // 4-level deep Netscape bookmark tree flattens depth >= 3 without creating an empty ghost folder
    const deepBookmarks = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3>Level 1</H3>
        <DL><p>
          <DT><H3>Level 2</H3>
          <DL><p>
            <DT><H3>Level 3</H3>
            <DL><p>
              <DT><H3>Level 4 Empty Parent</H3>
              <DL><p>
                <DT><A HREF="https://deep.example/leaf">Leaf</A>
              </DL><p>
            </DL><p>
          </DL><p>
        </DL><p>
      </DL><p>`;
    const deepParsed = parseTabGroupFromTextOrHtml(deepBookmarks);
    assert.equal(deepParsed.tabs.length, 1);
    assert.equal(deepParsed.tabs[0].url, 'https://deep.example/leaf');
    assert.equal(
      deepParsed.groups?.some((g) => g.groupName === 'Level 4 Empty Parent' && g.tabs.length === 0),
      false
    );
  });
});

