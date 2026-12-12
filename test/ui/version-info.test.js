// (fork) The title screen's version and contact links (public/js/ui/about.js).
//   GitHub #98: the version line says the running version + commit (plus Fish Edition when SP_SERVER_BRAND=fish); the
//               repository link and About point to YuriRestia/Stronghold-Protocol-EN-translation.
//   GitHub #99: "What's new" lists the latest commits (server/serverInfo.js, test/server-info.test.js).
//   GitHub #100: links that open a new issue with its form and version filled in (About, What's new, 设置 → 问题反馈).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APP_VERSION } from '../../shared/constants.js';
import { REPO, ISSUES_URL, serverBrand, versionText, newIssueUrl, linkRefs, buildLabelParts } from '../../public/js/ui/about.js';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('#98: repository points to YuriRestia and versionText honours SP_SERVER_BRAND', () => {
  assert.equal(REPO, 'https://github.com/YuriRestia/Stronghold-Protocol-EN-translation');
  assert.equal(ISSUES_URL, `${REPO}/issues`);
  assert.equal(serverBrand(null), 'yuri');
  assert.equal(serverBrand({ brand: 'yuri' }), 'yuri');
  assert.equal(serverBrand({ brand: 'fish' }), 'fish');

  // Default (yuri)
  assert.equal(versionText(null), APP_VERSION);
  assert.equal(versionText(false), APP_VERSION);
  assert.equal(versionText({ commit: '0123456789abcdef' }), `${APP_VERSION} (0123456)`);

  // SP_SERVER_BRAND=fish
  assert.equal(versionText({ brand: 'fish' }), `${APP_VERSION} Fish Edition`);
  assert.equal(versionText({ brand: 'fish', commit: '0123456789abcdef' }), `${APP_VERSION} Fish Edition (0123456)`);

  const title = read('public/js/screens/title.js');
  assert.match(title, /<a class="title-repo" href=\$\{REPO\} target="_blank" rel="noopener noreferrer">\$\{t\('项目仓库'\)\}<\/a>/);
  assert.match(title, /<\$\{VersionButton\} \/>/);
  assert.doesNotMatch(title, /sganggs\/Stronghold-Protocol"/);
  assert.doesNotMatch(read('public/js/ui/about.js'), /evenifyouforget/);
});

test('(fork) a test server\'s build label: only with SP_BUILD_LABEL\'s label and a commit, in the title\'s top-left corner', () => {
  const info = { label: 'staging', commit: '0123456789abcdef0123', date: '2026-12-12T15:20:51+07:00', changes: [{ subject: 'Merge feature/x into staging' }] };
  assert.deepEqual(buildLabelParts(info), {
    name: 'STAGING', commit: '0123456', href: `${REPO}/commit/0123456789abcdef0123`, when: '2026-12-12 15:20', subject: 'Merge feature/x into staging',
  });
  // a live server writes no label: nothing shows
  for (const none of [null, false, {}, { commit: 'abc' }, { label: 'staging' }]) assert.equal(buildLabelParts(none), null, JSON.stringify(none));
  assert.deepEqual(buildLabelParts({ label: 'qa', commit: 'abcdef0' }), { name: 'QA', commit: 'abcdef0', href: `${REPO}/commit/abcdef0`, when: '', subject: '' });
  const title = read('public/js/screens/title.js');
  assert.match(title, /<div class="title-corner title-corner--tl">[\s\S]*?<\$\{BuildLabel\} \/><\/div>\n {4}<\/div>/);
  assert.match(read('public/css/screens/title.css'), /\n\.build-label \{/);
});

test('#100: a new issue opens its form in the player\'s language with the version filled in', () => {
  const yuriInfo = { brand: 'yuri', commit: 'abcdef0123456789' };
  const fishInfo = { brand: 'fish', commit: 'abcdef0123456789' };
  const vy = encodeURIComponent(`${APP_VERSION} (abcdef0)`);
  const vf = encodeURIComponent(`${APP_VERSION} Fish Edition (abcdef0)`);

  assert.equal(newIssueUrl('bug', 'en', yuriInfo), `${ISSUES_URL}/new?template=BugReport.en.yml&version=${vy}`);
  assert.equal(newIssueUrl('feature', 'ja', yuriInfo), `${ISSUES_URL}/new?template=FeatureRequest.en.yml&version=${vy}`);
  assert.equal(newIssueUrl('bug', 'zh', yuriInfo), `${ISSUES_URL}/new?template=BugReport.yml&version=${vy}`);
  assert.equal(newIssueUrl('feature', 'zh-TW', null), `${ISSUES_URL}/new?template=FeatureRequest.yml&version=${encodeURIComponent(APP_VERSION)}`);
  assert.equal(newIssueUrl('bug', 'en', fishInfo), `${ISSUES_URL}/new?template=BugReport.en.yml&version=${vf}`);

  // each form exists and has the field the query fills
  for (const form of ['BugReport.yml', 'BugReport.en.yml', 'FeatureRequest.yml', 'FeatureRequest.en.yml']) {
    assert.match(read(`.github/ISSUE_TEMPLATE/${form}`), /^\s+id: version$/m, form);
  }
  const settings = read('public/js/ui/settings.js');
  assert.match(settings, /import \{ ISSUES_URL, IssueLinks \} from '\.\/about\.js';/);
  assert.match(settings, /<\$\{IssueLinks\} class="set-diag__issues" \/>/);
});

test('contact and rights holders match the selected server brand across all 5 languages', () => {
  const about = read('public/js/ui/about.js');
  const yuriIntros = [...about.matchAll(/yuri:\s*\{\s*intro:\s*'(.*)'/gm)].map((m) => m[1]);
  const fishIntros = [...about.matchAll(/fish:\s*\{\s*intro:\s*'(.*)'/gm)].map((m) => m[1]);
  assert.equal(yuriIntros.length, 5);
  assert.equal(fishIntros.length, 5);
  for (const s of [...yuriIntros, ...fishIntros]) assert.match(s, /\{issues\}/);

  const rightsLines = [...about.matchAll(/rights:\s*'(.*)'/gm)].map((m) => m[1]);
  assert.equal(rightsLines.length, 10);
  // Alternating yuri (has {email}) and fish (has {issues}, no {email})
  for (let i = 0; i < 10; i++) {
    if (i % 2 === 0) {
      assert.match(rightsLines[i], /\{email\}/);
    } else {
      assert.match(rightsLines[i], /\{issues\}/);
      assert.doesNotMatch(rightsLines[i], /\{email\}/);
    }
  }
});

test('#99: a change links its pull request, the number GitHub appends on merge; other numbers stay text', () => {
  const [before, link, after] = linkRefs("Sync Yuri's dev-0.2: English templates (Yuri #17) (#54)");
  assert.equal(before, "Sync Yuri's dev-0.2: English templates (Yuri #17) (");
  assert.equal(link.props.href, `${REPO}/pull/54`);
  assert.equal(link.props.children, '#54');
  assert.equal(after, ')');
  assert.deepEqual(linkRefs('Merge branch main'), ['Merge branch main']);
  assert.deepEqual(linkRefs('Fixes #12 in the shop'), ['Fixes #12 in the shop']);
});
