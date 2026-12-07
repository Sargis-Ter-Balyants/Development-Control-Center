import { integration } from './adapters.mjs';
const at = time => '2026-01-14T' + time + ':00Z';

export const demoProject = { id: 'demo', name: 'Release Notes Studio', demo: true };
export const demo = {
  integrations: [
    integration('Git', 'demo', 'feature/report-filters'), integration('Codex', 'demo', 'Review report ready'),
    integration('Trello', 'demo', '3 example cards'), integration('System', 'demo', 'Sample readings')
  ],
  git: {
    branch: 'feature/report-filters', count: 3,
    files: [{ status: ' M', path: 'src/filters.js' }, { status: 'M ', path: 'test/filters.test.js' }, { status: '??', path: 'docs/filter-guide.md' }],
    recent: [{ id: 'a68fc12', title: 'Add accessible filter controls', status: 'Commit', time: at('10:12') }]
  },
  codex: { summary: 'Prepared a review summary and two screenshots for the filter controls.', updatedAt: at('10:42') },
  resources: { cpuPercent: 0.08, rssBytes: 47 * 1024 ** 2, memoryBytes: 8 * 1024 ** 3, freeBytes: 2.6 * 1024 ** 3, load1: 1.08, upSeconds: 2700, diskFreeBytes: 62 * 1024 ** 3 },
  tasks: [
    { id: 'REL-14', title: 'Add release note filters', status: 'In review', summary: 'Filter release notes by audience and release type.', source: 'Example tracker', time: at('10:42') },
    { id: 'REL-16', title: 'Document CSV export settings', status: 'Ready', summary: 'Add setup instructions for the next release.', source: 'Example tracker', time: at('09:21') },
    { id: 'REL-12', title: 'Audit keyboard navigation', status: 'Done', summary: 'Checked tab order and focus return throughout the editor.', source: 'Example tracker', time: at('08:38') }
  ],
  decisions: [{ id: 'DEC-04', title: 'Choose the default release filter', status: 'Awaiting decision',
    summary: 'Show all release types by default, or remember the last selection on this device.' },
  { id: 'DEC-03', title: 'Keep audience labels in the release feed', status: 'Resolved', summary: 'Use visible labels and maintain the existing reading order.' }],
  reviews: [{ id: 'REV-14', title: 'Release note filter controls', status: 'In review',
    summary: 'The filter strip now groups release type and audience. Clearing both filters restores the original feed.',
    checks: [{ title: 'Filter behavior', status: 'Passed' }, { title: 'Keyboard navigation and focus', status: 'Passed' },
      { title: 'Layout at phone width', status: 'Passed' }, { title: 'Editorial sign-off', status: 'Pending' }] }],
  activity: [
    { time: at('10:42'), source: 'Review', level: 'info', message: 'Review notes and two comparison screenshots are ready.' },
    { time: at('10:38'), source: 'Verification', level: 'info', message: '23 assertions passed for filtering and keyboard navigation.' },
    { time: at('10:21'), source: 'Git', level: 'info', message: 'Three files changed on feature/report-filters.' },
    { time: at('10:05'), source: 'Review', level: 'warning', message: 'Editorial sign-off is pending.' }
  ],
  history: [{ id: 'REL-12', title: 'Audit keyboard navigation', status: 'Done', time: at('08:38') },
    { id: 'REL-11', title: 'Add release date to list items', status: 'Done', time: at('08:11') }],
  evidence: [{ id: 'before', title: 'Before · Release feed', summary: 'Example capture before adding filters.' },
    { id: 'after', title: 'After · Release feed', summary: 'Example capture with audience and release type controls.' }]
};

export const sampleDiff = {
  working: ['diff --git a/src/filters.js b/src/filters.js', '--- a/src/filters.js', '+++ b/src/filters.js',
    '@@ -1,2 +1,4 @@', '-export const filters = [];', '+export const filters = ["Audience", "Release type"];',
    '+export const reset = () => [];'].join('\n'),
  staged: ['diff --git a/test/filters.test.js b/test/filters.test.js', '--- a/test/filters.test.js', '+++ b/test/filters.test.js',
    '@@ -1 +1,2 @@', '+assert.deepEqual(reset(), []);'].join('\n')
};
