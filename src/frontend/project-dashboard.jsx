/**
 * project-dashboard.jsx
 * -----------------------------------------------------------------------------
 * Forge UI Kit 2 (`@forge/react`) `jira:projectPage` showing a project-wide
 * overview of all Failure Classes, their rule-evaluated Learning Debt status,
 * coverage metrics, key gaps, and unconfirmed incidents awaiting triage.
 * -----------------------------------------------------------------------------
 */

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tag,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const pageContainerStyle = xcss({
  padding: 'space.300',
});

const kpiTileStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  paddingBlock: 'space.150',
  paddingInline: 'space.200',
  backgroundColor: 'elevation.surface',
});

const tableCardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
  backgroundColor: 'elevation.surface',
});

const DASHBOARD_HEAD = {
  cells: [
    { key: 'class', content: 'Failure Class', width: 24 },
    { key: 'status', content: 'Learning Status', width: 20 },
    { key: 'coverage', content: 'Coverage', width: 16 },
    { key: 'signal', content: 'Key Signal', width: 26 },
    { key: 'links', content: 'Open in Jira', width: 14 },
  ],
};

function KpiTile({ label, value }) {
  return (
    <Box xcss={kpiTileStyle}>
      <Stack space="space.025">
        <Text>{label}</Text>
        <Heading as="h3">{String(value)}</Heading>
      </Stack>
    </Box>
  );
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'challenged', label: 'Challenged' },
  { key: 'verified', label: 'Verified' },
];

const App = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await invoke('getDashboardData');
      setData(res);
    } catch (err) {
      setError(err?.message || 'Failed to load project learning debt dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (loading) {
    return (
      <Box xcss={pageContainerStyle}>
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" />
          <Text>Loading Project Learning Debt Dashboard...</Text>
        </Inline>
      </Box>
    );
  }

  if (error) {
    return (
      <Box xcss={pageContainerStyle}>
        <SectionMessage appearance="error" title="Could not load Learning Debt Dashboard">
          <Text>{error}</Text>
        </SectionMessage>
      </Box>
    );
  }

  if (!data || data.status !== 'ok') {
    return (
      <Box xcss={pageContainerStyle}>
        <SectionMessage appearance="warning" title="Insufficient access">
          <Text>{data?.message || 'Cannot read project issues with your permissions.'}</Text>
        </SectionMessage>
      </Box>
    );
  }

  const { projectKey, summaryKpis, classes, unconfirmedIncidents } = data;

  const filteredClasses = (classes || []).filter((cls) => {
    if (filter === 'all') return true;
    if (filter === 'challenged') return cls.status === 'Challenged';
    if (filter === 'verified') return cls.status === 'Verified';
    if (filter === 'attention') {
      return (
        cls.status === 'Challenged' ||
        cls.status === 'Not identified' ||
        cls.status === 'Applied' ||
        cls.status === 'Identified'
      );
    }
    return true;
  });

  const rows = filteredClasses.map((cls) => ({
    key: cls.classId,
    cells: [
      {
        key: 'class',
        content: (
          <Stack space="space.050">
            <Strong>{cls.name}</Strong>
            {cls.components?.length > 0 && (
              <Inline space="space.050" shouldWrap>
                {cls.components.map((comp) => (
                  <Tag key={comp} text={comp} color="blueLight" />
                ))}
              </Inline>
            )}
            {cls.expectedControlId && (
              <Inline space="space.050" alignBlock="center">
                <Text>Control:</Text>
                <Code>{cls.expectedControlId}</Code>
              </Inline>
            )}
          </Stack>
        ),
      },
      {
        key: 'status',
        content: (
          <Stack space="space.050">
            <Lozenge appearance={cls.lozengeAppearance} isBold>
              {cls.wording}
            </Lozenge>
            {cls.latestVerifiedAt && (
              <Text>Verified: {cls.latestVerifiedAt}</Text>
            )}
          </Stack>
        ),
      },
      {
        key: 'coverage',
        content: (
          <Text>
            {cls.counts?.incidents ?? 0} inc · {cls.counts?.doneActions ?? 0} done act ·{' '}
            {cls.counts?.acceptedEvidence ?? 0} ev
          </Text>
        ),
      },
      {
        key: 'signal',
        content: <Text>{cls.topReason}</Text>,
      },
      {
        key: 'links',
        content: (
          <Stack space="space.050">
            {cls.latestIncidentKey && cls.latestIncidentUrl && (
              <Link href={cls.latestIncidentUrl} openNewTab>
                {cls.latestIncidentKey} (Latest)
              </Link>
            )}
            {cls.targetActionKey &&
              cls.targetActionUrl &&
              cls.targetActionKey !== cls.latestIncidentKey && (
                <Link href={cls.targetActionUrl} openNewTab>
                  {cls.targetActionKey} (Action)
                </Link>
              )}
          </Stack>
        ),
      },
    ],
  }));

  return (
    <Box xcss={pageContainerStyle}>
      <Stack space="space.250">
        {/* Header */}
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Heading as="h2">Learning Debt Overview · {projectKey}</Heading>
            <Lozenge appearance="default">Done ≠ Verified</Lozenge>
          </Inline>
          <Button appearance="subtle" onClick={loadData}>
            Refresh
          </Button>
        </Inline>

        {/* Summary KPIs */}
        <Inline space="space.150" shouldWrap>
          <KpiTile label="Failure classes" value={summaryKpis?.totalClasses ?? 0} />
          <KpiTile
            label="Urgent (Challenged / Recurring)"
            value={summaryKpis?.urgentCount ?? 0}
          />
          <KpiTile
            label="Not verified (Applied / Identified)"
            value={summaryKpis?.notVerifiedCount ?? 0}
          />
          <KpiTile label="Verified" value={summaryKpis?.verifiedCount ?? 0} />
          <KpiTile
            label="Unconfirmed incidents"
            value={summaryKpis?.unconfirmedCount ?? 0}
          />
        </Inline>

        {/* Failure Class Table */}
        <Box xcss={tableCardStyle}>
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Heading as="h4">All Failure Classes ({filteredClasses.length})</Heading>
              <Inline space="space.075" shouldWrap>
                {FILTERS.map((f) => (
                  <Button
                    key={f.key}
                    appearance={filter === f.key ? 'primary' : 'subtle'}
                    onClick={() => setFilter(f.key)}
                  >
                    {f.label}
                  </Button>
                ))}
              </Inline>
            </Inline>

            <DynamicTable
              head={DASHBOARD_HEAD}
              rows={rows}
              emptyView={
                <Text>No failure classes match the current filter in {projectKey}.</Text>
              }
            />
          </Stack>
        </Box>

        {/* Unconfirmed Incidents Queue */}
        {unconfirmedIncidents?.length > 0 && (
          <SectionMessage
            appearance="information"
            title={`Unconfirmed incidents awaiting classification (${unconfirmedIncidents.length})`}
          >
            <Stack space="space.075">
              {unconfirmedIncidents.map((inc) => (
                <Inline key={inc.key} space="space.100" alignBlock="center" shouldWrap>
                  {inc.url ? (
                    <Link href={inc.url} openNewTab>
                      {inc.key}
                    </Link>
                  ) : (
                    <Strong>{inc.key}</Strong>
                  )}
                  <Text>{inc.summary}</Text>
                  {inc.components?.map((c) => (
                    <Tag key={c} text={c} color="blueLight" />
                  ))}
                </Inline>
              ))}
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
