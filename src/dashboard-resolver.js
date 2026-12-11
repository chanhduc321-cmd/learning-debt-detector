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
  return loadProjectDashboard(projectKey, siteUrl);
});

export const handler = resolver.getDefinitions();
