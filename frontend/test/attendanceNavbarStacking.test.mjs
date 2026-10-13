import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../src');
const topbar = fs.readFileSync(path.join(root, 'components/layout/Topbar.jsx'), 'utf8');
const sidebar = fs.readFileSync(path.join(root, 'components/layout/Sidebar.jsx'), 'utf8');
const formatted = fs.readFileSync(path.join(root, 'features/attendance/FormattedAttendanceTable.jsx'), 'utf8');

function getZIndex(source, name, expression) {
  const match = source.match(expression);
  assert.ok(match, 'Expected ' + name + ' to retain a z-index');
  return Number(match[1]);
}

test('sticky employee names never paint over the dashboard navbar', () => {
  const navbar = getZIndex(topbar, 'topbar', /<header className="sticky top-0 z-(\d+)/);
  const heading = getZIndex(formatted, 'employee column heading', /'sticky left-0 z-(\d+) min-w-\[230px\]/);
  const cells = getZIndex(formatted, 'employee data cells', /`sticky left-0 z-(\d+) border-b border-r/);
  assert.ok(navbar > heading, 'Navbar must be above sticky employee heading');
  assert.ok(navbar > cells, 'Navbar must be above sticky employee names');
  assert.ok(heading > cells, 'Employee heading must appear above the names during table scroll');
  assert.match(formatted, /overflow-x-auto/);
});

test('mobile navigation overlay and drawer stay above the navbar', () => {
  const navbar = getZIndex(topbar, 'topbar', /<header className="sticky top-0 z-(\d+)/);
  const backdrop = getZIndex(sidebar, 'mobile backdrop', /className="fixed inset-0 z-(\d+) cursor-default/);
  const drawer = getZIndex(sidebar, 'sidebar drawer', /className=\{`fixed inset-y-0 left-0 z-(\d+)/);
  assert.ok(backdrop > navbar, 'Open navigation needs to shade the top bar');
  assert.ok(drawer > backdrop, 'Drawer must be usable over its backdrop');
});
