/**
 * dashboard-resolver.js
 * -----------------------------------------------------------------------------
 * Forge backend resolver for the `jira:projectPage` Learning Debt Dashboard.
 * -----------------------------------------------------------------------------
 */

import Resolver from '@forge/resolver';
import { loadProjectDashboard } from './services/atlassian-data.js';

const resolver = new Resolver();

resolver.define('getDashboardData', async (req) => {
  const projectKey = req.context?.extension?.project?.key;
  const siteUrl = req.context?.siteUrl || null;
  console.log(`[dashboard:getDashboardData] projectKey=${projectKey} siteUrl=${siteUrl || '(none)'}`);
  const zone = req.payload?.timeZone;
  let today;
  let validZone = 'UTC';
  if (typeof zone === 'string' && zone.trim()) {
    try {
      today = new Intl.DateTimeFormat('en-CA', { timeZone: zone.trim() }).format(new Date());
      validZone = zone.trim();
    } catch { /* An invalid display preference falls back to UTC. */ }
  }
  return loadProjectDashboard(projectKey, siteUrl, today, validZone);
});

export const handler = resolver.getDefinitions();
