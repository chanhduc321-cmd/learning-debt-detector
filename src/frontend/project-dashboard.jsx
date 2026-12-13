/**
 * project-dashboard.jsx
 * -----------------------------------------------------------------------------
 * Forge UI Kit 2 (`@forge/react` ^12.6.1) `jira:projectPage` Learning Debt
 * Overview console (`UX-04A`).
 *
 * Key guarantees:
 *   - Eliminates duplicate `jira:projectPage` header; uses compact context bar.
 *   - Equal-width elevated KPI cards (`grow="fill"`) with semantic accents.
 *   - Defaults to `Needs attention` queue and persists filter across returns.
 *   - Responsive 4-column queue table (`Failure class`, `Status & Due`,
 *     `Next step` with `maxLines={2}`, `Issue`) that avoids narrow crushing
 *     and right-edge clipping.
 *   - Separates `classes` units (KPIs & filters) from `actions` units.
 *   - Never shows "All clear" when data is partial or restricted.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  DynamicTable,
  EmptyState,
  Heading,
  Icon,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  Text,
  Tooltip,
  useProductContext,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import {
  expandedActionRowStyle,
  getStatusVisuals,
  kpiCardStyles,
  pageContainerStyle,
  sunkenBoxStyle,
  tableCardStyle,
} from './components/ui-tokens.js';
import {
  EN,
  formatActionCount,
  formatClassCount,
  formatIncidentCount,
} from './i18n/en.js';
import {
  formatClockTimeInZone,
  getTodayDateInZone,
  resolveDisplayTimeZone,
} from './lib/datetime.js';
import {
  computeDashboardMetrics,
  detectDashboardState,
  detectFilterExits,
  filterDashboardClasses,
  hasDashboardPartialScope,
  rankDashboardClasses,
} from './lib/dashboard-model.js';

const FILTER_STORAGE_KEY = 'ldd.dashboard.activeFilter';
const VALID_FILTERS = ['needs_attention', 'challenged', 'verified', 'all'];

function readSavedFilter() {
  try {
    if (typeof globalThis.sessionStorage === 'undefined') return 'needs_attention';
    const saved = globalThis.sessionStorage.getItem(FILTER_STORAGE_KEY);
    return VALID_FILTERS.includes(saved) ? saved : 'needs_attention';
  } catch {
    return 'needs_attention';
  }
}

function saveFilterPreference(filterKey) {
  try {
    if (typeof globalThis.sessionStorage !== 'undefined') {
      globalThis.sessionStorage.setItem(FILTER_STORAGE_KEY, filterKey);
    }
  } catch {
    // Ignore storage unavailability in sandboxed contexts.
  }
}

const DASHBOARD_HEAD = {
  cells: [
    { key: 'class', content: EN.dashboard.tableHeaders.failureClass, width: 34 },
    { key: 'statusDue', content: 'Status & Due', width: 24 },
    { key: 'nextStep', content: EN.dashboard.tableHeaders.nextStep, width: 28 },
    { key: 'action', content: EN.dashboard.tableHeaders.action, width: 14 },
  ],
};

function KpiTile({ label, count, unitText, tone = 'neutral', isActive, onSelect }) {
  return (
    <Stack grow="fill">
      <Box xcss={kpiCardStyles[tone] || kpiCardStyles.neutral}>
        <Stack grow="fill" space="space.075">
          <Inline spread="space-between" alignBlock="center" space="space.100">
            <Text size="small" weight="semibold" color="color.text.subtle">
              {label}
            </Text>
            {onSelect && (
              <Button
                appearance={isActive ? 'primary' : 'subtle'}
                spacing="compact"
                onClick={onSelect}
              >
                {isActive ? 'Active' : 'Filter'}
              </Button>
            )}
          </Inline>
          <Inline space="space.100" alignBlock="baseline">
            <Heading size="large" as="h3">
              {String(count)}
            </Heading>
            <Text size="small" color="color.text.subtle">
              {unitText}
            </Text>
          </Inline>
        </Stack>
      </Box>
    </Stack>
  );
}

const App = () => {
  const productContext = useProductContext();
  const [bridgeTimezone, setBridgeTimezone] = useState(null);

  useEffect(() => {
    let active = true;
    if (typeof view?.getContext !== 'function') return undefined;
    Promise.resolve(view.getContext())
      .then((ctx) => {
        if (active && ctx?.timezone) setBridgeTimezone(ctx.timezone);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const jiraTimeZone = productContext?.timezone || bridgeTimezone || null;
  const effectiveTz = resolveDisplayTimeZone(jiraTimeZone).timeZone;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState(() => readSavedFilter());
  const [expandedClassIds, setExpandedClassIds] = useState(() => new Set());
  const [showUnclassified, setShowUnclassified] = useState(false);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState('');
  const [filterExitNames, setFilterExitNames] = useState([]);

  const prevFilteredRef = useRef([]);
  const activeFilterRef = useRef(filter);
  activeFilterRef.current = filter;
  const loadReqIdRef = useRef(0);

  useEffect(() => {
    return () => {
      loadReqIdRef.current += 1;
    };
  }, []);

  const updateFilter = (nextFilter) => {
    setFilter(nextFilter);
    setFilterExitNames([]);
    saveFilterPreference(nextFilter);
  };

  const loadData = useCallback(
    async ({ isManualRefresh = false } = {}) => {
      const reqId = ++loadReqIdRef.current;
      setLoading(true);
      setError('');
      try {
        const res = await invoke('getDashboardData', {
          timeZone: jiraTimeZone || undefined,
        });
        if (reqId !== loadReqIdRef.current) return;
        setData(res);
        setLastUpdatedLabel(formatClockTimeInZone(effectiveTz));

        if (isManualRefresh && res?.status === 'ok') {
          const todayDate = getTodayDateInZone(effectiveTz);
          const nextRanked = rankDashboardClasses(res.classes || [], { todayDate });
          const exited = detectFilterExits(
            prevFilteredRef.current,
            nextRanked,
            activeFilterRef.current,
          );
          setFilterExitNames(exited);
        } else {
          setFilterExitNames([]);
        }
      } catch (err) {
        if (reqId !== loadReqIdRef.current) return;
        setError(err?.message || 'Failed to load project learning debt dashboard.');
      } finally {
        if (reqId === loadReqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [effectiveTz, jiraTimeZone],
  );

  useEffect(() => {
    loadData({ isManualRefresh: false });
  }, [loadData]);

  const todayDate = getTodayDateInZone(effectiveTz);
  const rankedClasses =
    data?.status === 'ok' ? rankDashboardClasses(data.classes || [], { todayDate }) : [];
  const unconfirmedIncidents = data?.unconfirmedIncidents || [];
  const metrics = computeDashboardMetrics(rankedClasses, unconfirmedIncidents);
  const filteredClasses = filterDashboardClasses(rankedClasses, filter);
  prevFilteredRef.current = filteredClasses;
  const hasPartialScope = hasDashboardPartialScope(data, rankedClasses);

  const viewState = detectDashboardState({
    data,
    error,
    rankedClasses,
    filteredClasses,
    activeFilter: filter,
    unconfirmedIncidents,
  });

  const toggleExpandClass = (classId) => {
    setExpandedClassIds((prev) => {
      const next = new Set(prev);
      if (next.has(classId)) next.delete(classId);
      else next.add(classId);
      return next;
    });
  };

  if (loading && !data) {
    return (
      <Box xcss={pageContainerStyle}>
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" />
          <Text>{EN.app.loadingDashboard}</Text>
        </Inline>
      </Box>
    );
  }

  if (viewState === 'network_error') {
    return (
      <Box xcss={pageContainerStyle}>
        <EmptyState
          header={EN.dashboard.states.networkErrorTitle}
          description={error || data?.message || 'Temporary connection or Jira API error.'}
          primaryAction={
            <Button appearance="primary" onClick={() => loadData({ isManualRefresh: true })}>
              {EN.dashboard.states.networkErrorAction}
            </Button>
          }
        />
      </Box>
    );
  }

  if (viewState === 'insufficient_access') {
    return (
      <Box xcss={pageContainerStyle}>
        <EmptyState
          header={EN.dashboard.states.insufficientAccessTitle}
          description={data?.message || EN.dashboard.states.insufficientAccessBody}
          primaryAction={
            <Button appearance="default" onClick={() => loadData({ isManualRefresh: true })}>
              {EN.app.refreshDashboard}
            </Button>
          }
        />
      </Box>
    );
  }

  const projectKey = data?.projectKey || 'Project';
  const expandedClasses = filteredClasses.filter(
    (cls) => cls.actions.length > 1 && expandedClassIds.has(cls.classId),
  );

  const filterButtons = [
    {
      key: 'needs_attention',
      label: EN.dashboard.filters.needs_attention,
      count: metrics.needsAttentionClasses,
    },
    {
      key: 'challenged',
      label: EN.dashboard.filters.challenged,
      count: metrics.challengedClasses,
    },
    {
      key: 'verified',
      label: EN.dashboard.filters.verified,
      count: metrics.verifiedClasses,
    },
    {
      key: 'all',
      label: EN.dashboard.filters.all,
      count: metrics.totalClasses,
    },
  ];

  const tableRows = filteredClasses.map((cls) => {
    const visuals = getStatusVisuals(cls.status);
    const isExpanded = expandedClassIds.has(cls.classId);
    const hasMultiActions = cls.actions.length > 1;
    const requiredControls = cls.counts?.requiredControls ?? 0;
    const verifiedControls = cls.counts?.verifiedControls ?? 0;

    return {
      key: cls.classId,
      cells: [
        {
          key: 'class',
          content: (
            <Stack space="space.050">
              <Text weight="bold">{cls.name}</Text>
              <Inline space="space.050" alignBlock="center" shouldWrap>
                {(cls.components || []).map((comp) => (
                  <Tag key={comp} text={comp} color="blueLight" />
                ))}
                {requiredControls > 1 && (
                  <Lozenge appearance="default">
                    {`${verifiedControls}/${requiredControls} controls`}
                  </Lozenge>
                )}
              </Inline>
              {hasMultiActions && (
                <Inline>
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    iconBefore={isExpanded ? 'chevron-down' : 'chevron-right'}
                    onClick={() => toggleExpandClass(cls.classId)}
                  >
                    {isExpanded
                      ? EN.dashboard.hideActions(cls.actions.length)
                      : EN.dashboard.showActions(cls.actions.length)}
                  </Button>
                </Inline>
              )}
            </Stack>
          ),
        },
        {
          key: 'statusDue',
          content: (
            <Stack space="space.050">
              <Inline space="space.050" alignBlock="center" shouldWrap>
                <Lozenge appearance={visuals.lozengeAppearance} isBold>
                  {cls.wording}
                </Lozenge>
                {cls.sourceLabel && <Lozenge appearance="default">{cls.sourceLabel}</Lozenge>}
              </Inline>
              {cls.restricted ? (
                <Lozenge appearance="default">{EN.dashboard.dueRestricted}</Lozenge>
              ) : cls.overdueSince ? (
                <Lozenge appearance="removed" isBold>
                  {EN.dashboard.dueOverdue(cls.overdueSince)}
                </Lozenge>
              ) : (
                <Text size="small" color="color.text.subtle">
                  {EN.dashboard.dueNone}
                </Text>
              )}
            </Stack>
          ),
        },
        {
          key: 'nextStep',
          content: (
            <Stack space="space.050">
              <Text weight="semibold">{cls.nextStepLabel}</Text>
              <Text size="small" color="color.text.subtle" maxLines={2}>
                {cls.topReason}
              </Text>
            </Stack>
          ),
        },
        {
          key: 'action',
          content:
            cls.primaryIssueKey && cls.primaryIssueUrl ? (
              <LinkButton
                href={cls.primaryIssueUrl}
                target="_blank"
                appearance="default"
                spacing="compact"
              >
                {EN.app.openInJira(cls.primaryIssueKey)}
              </LinkButton>
            ) : (
              <Text size="small" color="color.text.subtle">
                —
              </Text>
            ),
        },
      ],
    };
  });

  return (
    <Box xcss={pageContainerStyle}>
      <Stack grow="fill" space="space.200">
        {/* Compact Enterprise Context Bar (Jira projectPage already renders "Learning Debt" title) */}
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance="inprogress" isBold>
              {projectKey}
            </Lozenge>
            <Tooltip content={EN.panel.principleTooltip}>
              <Lozenge appearance="default">{EN.app.principleBadge}</Lozenge>
            </Tooltip>
            {lastUpdatedLabel && (
              <Text size="small" color="color.text.subtle">
                {EN.dashboard.updatedAt(lastUpdatedLabel)}
              </Text>
            )}
          </Inline>

          <Inline space="space.100" alignBlock="center">
            {/* Structural slot reserved for future Export (UX-04A / UX-09A) */}
            <Button
              appearance="default"
              spacing="compact"
              isDisabled={loading}
              onClick={() => loadData({ isManualRefresh: true })}
            >
              {EN.app.refreshDashboard}
            </Button>
          </Inline>
        </Inline>

        {/* Partial / Restricted Scope Warning (always shown when partial/restricted, even on empty filter) */}
        {(viewState === 'ready_partial' || hasPartialScope) && (
          <SectionMessage appearance="warning" title={EN.dashboard.partialBannerTitle}>
            <Text>{EN.dashboard.partialBannerBody}</Text>
          </SectionMessage>
        )}

        {/* Filter-Exit Explanation After Refresh */}
        {filterExitNames.length > 0 && (
          <SectionMessage appearance="information" title={EN.dashboard.filterExitTitle}>
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Text>
                {EN.dashboard.filterExitBody(
                  filterExitNames,
                  EN.dashboard.filters[filter] || filter,
                )}
              </Text>
              <Button appearance="subtle" spacing="compact" onClick={() => setFilterExitNames([])}>
                {EN.app.close}
              </Button>
            </Inline>
          </SectionMessage>
        )}

        {/* Symmetric, Elevated Class-Scoped KPI Strip */}
        <Inline space="space.150" shouldWrap>
          <KpiTile
            label={EN.dashboard.kpis.needsAttention}
            count={metrics.needsAttentionClasses}
            unitText={formatClassCount(metrics.needsAttentionClasses)}
            tone={metrics.needsAttentionClasses > 0 ? 'warning' : 'neutral'}
            isActive={filter === 'needs_attention'}
            onSelect={() => updateFilter('needs_attention')}
          />
          <KpiTile
            label={EN.dashboard.kpis.challenged}
            count={metrics.challengedClasses}
            unitText={formatClassCount(metrics.challengedClasses)}
            tone={metrics.challengedClasses > 0 ? 'danger' : 'neutral'}
            isActive={filter === 'challenged'}
            onSelect={() => updateFilter('challenged')}
          />
          <KpiTile
            label={EN.dashboard.kpis.verified}
            count={metrics.verifiedClasses}
            unitText={formatClassCount(metrics.verifiedClasses)}
            tone={metrics.verifiedClasses > 0 ? 'success' : 'neutral'}
            isActive={filter === 'verified'}
            onSelect={() => updateFilter('verified')}
          />
          <KpiTile
            label={EN.dashboard.kpis.unclassified}
            count={metrics.unclassifiedIncidents}
            unitText={formatIncidentCount(metrics.unclassifiedIncidents)}
            tone={metrics.unclassifiedIncidents > 0 ? 'information' : 'neutral'}
            isActive={showUnclassified}
            onSelect={
              unconfirmedIncidents.length > 0
                ? () => setShowUnclassified((prev) => !prev)
                : undefined
            }
          />
        </Inline>

        {/* First-time Empty vs Active Queue Table */}
        {viewState === 'first_time_empty' ? (
          <Box xcss={tableCardStyle}>
            <EmptyState
              header={EN.dashboard.states.firstTimeTitle}
              description={EN.dashboard.states.firstTimeBody}
              primaryAction={
                <Button appearance="default" onClick={() => loadData({ isManualRefresh: true })}>
                  {EN.app.refreshDashboard}
                </Button>
              }
            />
          </Box>
        ) : (
          <Box xcss={tableCardStyle}>
            <Stack grow="fill" space="space.150">
              <Stack grow="fill" space="space.075">
                <Inline space="space.075" shouldWrap>
                  {filterButtons.map((btn) => (
                    <Button
                      key={btn.key}
                      appearance={filter === btn.key ? 'primary' : 'subtle'}
                      spacing="compact"
                      onClick={() => updateFilter(btn.key)}
                    >
                      {`${btn.label} (${formatClassCount(btn.count)})`}
                    </Button>
                  ))}
                </Inline>

                <Inline space="space.075" alignBlock="center">
                  <Icon
                    glyph="status-information"
                    color="color.icon.subtle"
                    size="small"
                    label=""
                  />
                  <Text size="small" color="color.text.subtle">
                    {EN.dashboard.rankingLegend}
                  </Text>
                </Inline>
              </Stack>

              {viewState === 'all_clear' ? (
                <EmptyState
                  header={EN.dashboard.states.allClearTitle}
                  description={EN.dashboard.states.allClearBody(metrics.totalClasses)}
                  primaryAction={
                    <Button appearance="default" onClick={() => updateFilter('all')}>
                      {EN.dashboard.states.allClearAction}
                    </Button>
                  }
                />
              ) : viewState === 'none_need_attention' ? (
                <EmptyState
                  header={EN.dashboard.states.noneNeedAttentionTitle}
                  description={EN.dashboard.states.noneNeedAttentionBody(
                    metrics.totalClasses,
                    metrics.observingClasses,
                    metrics.verifiedClasses,
                  )}
                  primaryAction={
                    <Button appearance="default" onClick={() => updateFilter('all')}>
                      {EN.dashboard.states.noneNeedAttentionAction}
                    </Button>
                  }
                />
              ) : viewState === 'filter_empty' ? (
                <EmptyState
                  header={EN.dashboard.states.filterEmptyTitle}
                  description={EN.dashboard.states.filterEmptyBody(
                    EN.dashboard.filters[filter] || filter,
                  )}
                  primaryAction={
                    <Button appearance="primary" onClick={() => updateFilter('all')}>
                      {EN.dashboard.states.filterEmptyAction}
                    </Button>
                  }
                />
              ) : (
                <DynamicTable head={DASHBOARD_HEAD} rows={tableRows} />
              )}

              {/* Expanded Multi-Action Breakdown Panels (per-action unit) */}
              {expandedClasses.map((cls) => (
                <Box key={`expanded-${cls.classId}`} xcss={sunkenBoxStyle}>
                  <Stack grow="fill" space="space.100">
                    <Inline spread="space-between" alignBlock="center" shouldWrap>
                      <Text weight="bold">
                        {`${cls.name} — ${EN.dashboard.expandedHeading(cls.actions.length)}`}
                      </Text>
                      <Button
                        appearance="subtle"
                        spacing="compact"
                        onClick={() => toggleExpandClass(cls.classId)}
                      >
                        {EN.dashboard.hideActions(cls.actions.length)}
                      </Button>
                    </Inline>

                    {cls.actions.map((act) => (
                      <Box key={act.key} xcss={expandedActionRowStyle}>
                        <Inline spread="space-between" alignBlock="center" shouldWrap>
                          <Stack space="space.025">
                            <Inline space="space.075" alignBlock="center" shouldWrap>
                              <Code>{act.key}</Code>
                              <Text weight="semibold">{act.summary}</Text>
                            </Inline>
                            <Inline space="space.100" alignBlock="center" shouldWrap>
                              <Lozenge
                                appearance={
                                  act.nextStep === 'viewEvidence'
                                    ? 'success'
                                    : act.nextStep === 'reviewRecurrence'
                                      ? 'removed'
                                      : 'moved'
                                }
                              >
                                {EN.dashboard.nextStepLabels[act.nextStep] || act.nextStep}
                              </Lozenge>
                              {act.overdueSince ? (
                                <Lozenge appearance="removed">
                                  {EN.dashboard.dueOverdue(act.overdueSince)}
                                </Lozenge>
                              ) : (
                                <Text size="small" color="color.text.subtle">
                                  {EN.dashboard.dueNone}
                                </Text>
                              )}
                            </Inline>
                          </Stack>

                          {act.url && (
                            <LinkButton
                              href={act.url}
                              target="_blank"
                              appearance="subtle"
                              spacing="compact"
                            >
                              {EN.app.openInJira(act.key)}
                            </LinkButton>
                          )}
                        </Inline>
                      </Box>
                    ))}
                  </Stack>
                </Box>
              ))}
            </Stack>
          </Box>
        )}

        {/* Collapsible Unclassified Incidents Drawer */}
        {unconfirmedIncidents.length > 0 && (
          <SectionMessage
            appearance="information"
            title={EN.dashboard.unclassifiedTitle(unconfirmedIncidents.length)}
          >
            <Stack grow="fill" space="space.100">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Text size="small">
                  Confirm a failure class inside each incident to track its postmortems and
                  verification controls.
                </Text>
                <Button
                  appearance="subtle"
                  spacing="compact"
                  onClick={() => setShowUnclassified((prev) => !prev)}
                >
                  {showUnclassified
                    ? EN.dashboard.unclassifiedHide
                    : EN.dashboard.unclassifiedShow(unconfirmedIncidents.length)}
                </Button>
              </Inline>

              {showUnclassified && (
                <Stack space="space.075">
                  {unconfirmedIncidents.map((inc) => (
                    <Inline key={inc.key} space="space.100" alignBlock="center" shouldWrap>
                      <Badge>{inc.priority || 'Incident'}</Badge>
                      {inc.url ? (
                        <Link href={inc.url} openNewTab>
                          {inc.key}
                        </Link>
                      ) : (
                        <Text weight="semibold">{inc.key}</Text>
                      )}
                      <Text>{inc.summary}</Text>
                      {(inc.components || []).map((c) => (
                        <Tag key={c} text={c} color="blueLight" />
                      ))}
                    </Inline>
                  ))}
                </Stack>
              )}
            </Stack>
          </SectionMessage>
        )}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
