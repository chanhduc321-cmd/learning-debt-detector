/**
 * project-dashboard.jsx
 * -----------------------------------------------------------------------------
 * Forge UI Kit 2 (`@forge/react` ^12.6.1) `jira:projectPage` Learning Debt
 * Overview console (`UX-04A`).
 *
 * Key guarantees:
 *   - Eliminates duplicate `jira:projectPage` header; uses compact context bar.
 *   - Equal-width pressable KPI pairs with semantic accents.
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
  Pressable,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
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
  metricPairStyle,
  queueStyle,
  statusPillStyles,
  statusPillTextColors,
  tablePanelStyle,
} from './components/ui-tokens.js';
import { EN } from './i18n/en.js';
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
    { key: 'class', content: EN.dashboard.tableHeaders.failureClass, width: 24 },
    { key: 'status', content: EN.dashboard.tableHeaders.status, width: 22 },
    { key: 'actionDue', content: EN.dashboard.tableHeaders.actionDue, width: 20 },
    { key: 'nextStep', content: EN.dashboard.tableHeaders.nextStep, width: 22 },
    { key: 'latestIncident', content: EN.dashboard.tableHeaders.latestIncident, width: 12 },
  ],
};

const metricIcons = {
  warning: <Icon glyph="status-warning" color="color.icon.warning" label="" />,
  danger: <Icon glyph="status-error" color="color.icon.danger" label="" />,
  success: <Icon glyph="status-success" color="color.icon.success" label="" />,
  information: <Icon glyph="question-circle" color="color.icon.information" label="" />,
};

function KpiTile({ label, count, tone, isActive, onSelect }) {
  const styles = kpiCardStyles[tone];
  return (
    <Pressable
      xcss={isActive ? styles.selected : styles.base}
      isDisabled={!onSelect}
      onClick={onSelect}
    >
      <Stack grow="fill" space="space.075">
        <Text weight="semibold">{label}</Text>
        <Inline spread="space-between" alignBlock="center" space="space.050" shouldWrap>
          <Inline space="space.075" alignBlock="baseline">
            <Heading size="large" as="h3">{String(count)}</Heading>
            <Text size="small" color="color.text.subtle">
              {EN.dashboard.unit(count, tone === 'information')}
            </Text>
          </Inline>
          <Box xcss={styles.icon}>
            {metricIcons[tone]}
          </Box>
        </Inline>
      </Stack>
    </Pressable>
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
  const [expandedDetailIds, setExpandedDetailIds] = useState(() => new Set());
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
        const res = /** @type {{status: string, classes?: object[]}} */ (await invoke('getDashboardData', {
          timeZone: jiraTimeZone || effectiveTz || undefined,
        }));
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

  const toggleDetails = (classId) => {
    setExpandedDetailIds((prev) => {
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
              <Text weight="semibold">{cls.name}</Text>
              <Inline space="space.050" alignBlock="center" shouldWrap>
                {(cls.components || []).map((comp) => (
                  <Tag key={comp} text={comp} />
                ))}
                {requiredControls > 1 && (
                  <Lozenge appearance="default" maxWidth="none">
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
          key: 'status',
          content: (
            <Inline space="space.050" alignBlock="center" shouldWrap>
              <Box xcss={statusPillStyles[visuals.tone]}>
                <Text size="small" weight="bold" color={statusPillTextColors[visuals.tone]}>
                  {cls.wording}
                </Text>
              </Box>
              {cls.sourceLabel && (
                <Lozenge appearance="default" maxWidth="none">
                  {cls.sourceLabel}
                </Lozenge>
              )}
            </Inline>
          ),
        },
        {
          key: 'actionDue',
          content:
            cls.dueStatus === 'not_applicable' ? (
              <Text size="small" color="color.text.subtle">
                {EN.dashboard.dueNotApplicable}
              </Text>
            ) : (
              <Stack space="space.025" alignInline="start">
                {cls.dueActionKey &&
                  (cls.dueActionUrl ? (
                    <Link href={cls.dueActionUrl} openNewTab>
                      {`${cls.dueActionKey} ↗`}
                    </Link>
                  ) : (
                    <Code>{cls.dueActionKey}</Code>
                  ))}
                {cls.dueStatus === 'restricted' || cls.restricted ? (
                  <Lozenge appearance="default" maxWidth="none">
                    {EN.dashboard.dueRestricted}
                  </Lozenge>
                ) : cls.dueStatus === 'overdue' || cls.overdueSince ? (
                  <Text size="small" color="color.text.danger">
                    {EN.dashboard.dueOverdue(cls.overdueSince || cls.dueDate)}
                  </Text>
                ) : cls.dueStatus === 'due_today' && cls.dueDate ? (
                  <Text size="small" color="color.text.warning">
                    {EN.dashboard.dueToday(cls.dueDate)}
                  </Text>
                ) : cls.dueStatus === 'upcoming' && cls.dueDate ? (
                  <Text size="small" color="color.text.subtle">
                    {EN.dashboard.dueUpcoming(cls.dueDate)}
                  </Text>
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
          content: (() => {
            const isDetailsOpen = expandedDetailIds.has(cls.classId);
            return (
              <Stack space="space.050" alignInline="start">
                <Text weight="semibold">{cls.nextStepLabel}</Text>
                {cls.topReason && (
                  <Button
                    appearance="subtle"
                    spacing="compact"
                    iconBefore={isDetailsOpen ? 'chevron-down' : 'chevron-right'}
                    onClick={() => toggleDetails(cls.classId)}
                  >
                    {isDetailsOpen ? EN.dashboard.hideDetails : EN.dashboard.showDetails}
                  </Button>
                )}
                {isDetailsOpen && cls.topReason && (
                  <Text size="small" color="color.text.subtle">
                    {cls.topReason}
                  </Text>
                )}
              </Stack>
            );
          })(),
        },
        {
          key: 'latestIncident',
          content:
            cls.latestIncidentKey && cls.latestIncidentUrl ? (
              <Link href={cls.latestIncidentUrl} openNewTab>
                {`${cls.latestIncidentKey} ↗`}
              </Link>
            ) : cls.latestIncidentKey ? (
              <Code>{cls.latestIncidentKey}</Code>
            ) : (
              <Text size="small" color="color.text.subtle">
                —
              </Text>
            ),
        },
      ],
    };
  });

  const renderQueue = () => (
    <Box xcss={tablePanelStyle}>
      <Stack grow="fill" space="space.150">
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
                          maxWidth="none"
                        >
                          {EN.dashboard.nextStepLabels[act.nextStep] || act.nextStep}
                        </Lozenge>
                        {act.dueStatus === 'restricted' ? (
                          <Lozenge appearance="default" maxWidth="none">
                            {EN.dashboard.dueRestricted}
                          </Lozenge>
                        ) : act.dueStatus === 'overdue' || act.overdueSince ? (
                          <Lozenge appearance="removed" maxWidth="none">
                            {EN.dashboard.dueOverdue(act.overdueSince || act.dueDate)}
                          </Lozenge>
                        ) : act.dueStatus === 'due_today' && act.dueDate ? (
                          <Lozenge appearance="moved" maxWidth="none">
                            {EN.dashboard.dueToday(act.dueDate)}
                          </Lozenge>
                        ) : act.dueStatus === 'upcoming' && act.dueDate ? (
                          <Text size="small" color="color.text.subtle">
                            {EN.dashboard.dueUpcoming(act.dueDate)}
                          </Text>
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
  );

  return (
    <Box xcss={pageContainerStyle}>
      <Stack grow="fill" space="space.200">
        {/* Compact Enterprise Context Bar (Jira projectPage already renders "Learning Debt" title) */}
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance="inprogress">
              {projectKey}
            </Lozenge>
            <Tooltip content={EN.panel.principleTooltip}>
              <Lozenge appearance="default">{EN.app.principleBadge}</Lozenge>
            </Tooltip>
            {lastUpdatedLabel && (
              <Inline space="space.050" alignBlock="center">
                <Icon glyph="clock" size="small" color="color.icon.subtle" label="" />
                <Text size="small" color="color.text.subtle">
                  {EN.dashboard.updatedAt(lastUpdatedLabel)}
                </Text>
              </Inline>
            )}
          </Inline>

          <Inline space="space.100" alignBlock="center">
            {/* Structural slot reserved for future Export (UX-04A / UX-09A) */}
            <Button
              appearance="default"
              iconBefore="refresh"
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

        <Inline space="space.150" shouldWrap>
          <Box xcss={metricPairStyle}>
            <Inline space="space.150">
              <KpiTile
                label={EN.dashboard.kpis.needsAttention}
                count={metrics.needsAttentionClasses}
                tone="warning"
                isActive={filter === 'needs_attention'}
                onSelect={() => updateFilter('needs_attention')}
              />
              <KpiTile
                label={EN.dashboard.kpis.challenged}
                count={metrics.challengedClasses}
                tone="danger"
                isActive={filter === 'challenged'}
                onSelect={() => updateFilter('challenged')}
              />
            </Inline>
          </Box>
          <Box xcss={metricPairStyle}>
            <Inline space="space.150">
              <KpiTile
                label={EN.dashboard.kpis.verified}
                count={metrics.verifiedClasses}
                tone="success"
                isActive={filter === 'verified'}
                onSelect={() => updateFilter('verified')}
              />
              <KpiTile
                label={EN.dashboard.kpis.unclassified}
                count={metrics.unclassifiedIncidents}
                tone="information"
                isActive={showUnclassified}
                onSelect={unconfirmedIncidents.length ? () => setShowUnclassified(prev => !prev) : undefined}
              />
            </Inline>
          </Box>
        </Inline>

        {/* First-time Empty vs Active Queue Table */}
        {viewState === 'first_time_empty' ? (
          <Box>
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
          <Stack grow="fill" space="space.050">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Heading as="h2" size="medium">{EN.dashboard.classesTitle}</Heading>
              <Tooltip content={EN.dashboard.rankingLegend}>
                <Button appearance="subtle" spacing="compact" iconAfter="info">
                  {EN.dashboard.sortOrder}
                </Button>
              </Tooltip>
            </Inline>
            <Tabs
              id="learning-debt-classes"
              selected={VALID_FILTERS.indexOf(filter)}
              onChange={(index) => updateFilter(VALID_FILTERS[index])}
            >
              <TabList>
                {filterButtons.map(btn => (
                  <Tab key={btn.key}>{btn.label} <Badge>{btn.count}</Badge></Tab>
                ))}
              </TabList>
              {filterButtons.map(btn => (
                <TabPanel key={btn.key}>
                  {filter === btn.key ? renderQueue() : null}
                </TabPanel>
              ))}
            </Tabs>
          </Stack>
        )}

        {/* The incident drawer is independent of the failure-class filter. */}
        {unconfirmedIncidents.length > 0 && (
          <Box xcss={queueStyle}>
            <Stack grow="fill" space="space.100">
              <Inline spread="space-between" alignBlock="center" shouldWrap>
                <Inline space="space.100" alignBlock="center">
                  <Icon glyph="question-circle" color="color.icon.information" label="" />
                  <Text weight="semibold">{EN.dashboard.kpis.unclassified}</Text>
                  <Badge appearance="primary">{unconfirmedIncidents.length}</Badge>
                </Inline>
                <Button
                  appearance="subtle"
                  spacing="compact"
                  iconAfter={showUnclassified ? 'chevron-up' : 'chevron-down'}
                  onClick={() => setShowUnclassified((prev) => !prev)}
                >
                  {showUnclassified
                    ? EN.dashboard.unclassifiedHide
                    : EN.dashboard.unclassifiedShow(unconfirmedIncidents.length)}
                </Button>
              </Inline>

              {showUnclassified && (
                <Stack space="space.075">
                  <Text color="color.text.subtle" size="small">{EN.dashboard.unclassifiedHint}</Text>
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
          </Box>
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
