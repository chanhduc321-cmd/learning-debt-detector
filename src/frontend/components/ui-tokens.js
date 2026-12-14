/**
 * ui-tokens.js
 * -----------------------------------------------------------------------------
 * Native Atlassian Design System (ADS) `xcss` styles and semantic status
 * helpers for Forge UI Kit 2 (`@forge/react` ^12.6.1).
 *
 * Uses exclusively semantic ADS design tokens (`width: '100%'`, `elevation.*`,
 * `color.border.*`, `color.background.*`) so Light and Dark themes render
 * full-width without right-edge clipping or narrow hug-collapsed cards.
 * -----------------------------------------------------------------------------
 */

import { xcss } from '@forge/react';
export { getStatusVisuals } from '../lib/status-visuals.js';

export const pageContainerStyle = xcss({
  width: '100%',
  paddingBlock: 'space.100',
  paddingInline: 'space.050',
});

export const panelRootStyle = xcss({
  width: '100%',
  paddingBlock: 'space.050',
});

export const panelCardStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
});

export const sectionDividerStyle = xcss({
  width: '100%',
  borderTopColor: 'color.border',
  borderTopStyle: 'solid',
  borderTopWidth: 'border.width',
  paddingTop: 'space.200',
});

export const nextActionBoxStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.150',
});

export const timelineRowStyle = xcss({
  width: '100%',
  paddingBlock: 'space.075',
});

export const currentTimelineRowStyle = xcss({
  width: '100%',
  backgroundColor: 'color.background.information',
  borderColor: 'color.border.information',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.100',
});

export const incidentGroupRowStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.100',
});

export const disclosureRowStyle = xcss({
  width: '100%',
  borderTopColor: 'color.border',
  borderTopStyle: 'solid',
  borderTopWidth: 'border.width',
  paddingTop: 'space.100',
});

export const surfaceCardStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.150',
});

export const raisedBoxStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.150',
});

export const sunkenBoxStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.150',
});

export const disclosureBoxStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.100',
});

// Wrap pairs as a unit so the summary never leaves a single orphan card.
// The two Pressables inside a pair share the remaining width equally.
export const metricPairStyle = xcss({
  width: '416px',
  maxWidth: '100%',
  flexGrow: 1,
});

function metricStyles(tone) {
  const border = 'color.border.' + tone;
  const background = 'color.background.' + tone;
  const card = /** @type {const} */ ({
    width: '44%',
    minWidth: '0px',
    flexGrow: 1,
    textAlign: 'left',
    padding: 'space.150',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    borderTopWidth: 'border.width.selected',
  });
  return {
    base: xcss({ ...card, borderColor: 'color.border', borderTopColor: border, backgroundColor: 'elevation.surface' }),
    selected: xcss({ ...card, borderColor: border, backgroundColor: background }),
    icon: xcss({ backgroundColor: background, padding: 'space.075', borderRadius: 'border.radius.400' }),
  };
}

export const kpiCardStyles = {
  warning: metricStyles('warning'),
  danger: metricStyles('danger'),
  success: metricStyles('success'),
  information: metricStyles('information'),
};

export const queueStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'border.radius.100',
  padding: 'space.150',
});

export const expandedActionRowStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  paddingBlock: 'space.100',
  paddingInline: 'space.150',
});

export const tablePanelStyle = xcss({
  width: '100%',
  minWidth: '0px',
  paddingTop: 'space.150',
});

export const verdictCardStyles = {
  danger: xcss({
    width: '100%',
    backgroundColor: 'color.background.danger',
    borderColor: 'color.border.danger',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    padding: 'space.150',
  }),
  warning: xcss({
    width: '100%',
    backgroundColor: 'color.background.warning',
    borderColor: 'color.border.warning',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    padding: 'space.150',
  }),
  success: xcss({
    width: '100%',
    backgroundColor: 'color.background.success',
    borderColor: 'color.border.success',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    padding: 'space.150',
  }),
  information: xcss({
    width: '100%',
    backgroundColor: 'color.background.information',
    borderColor: 'color.border.information',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    padding: 'space.150',
  }),
  neutral: xcss({
    width: '100%',
    backgroundColor: 'color.background.neutral.subtle',
    borderColor: 'color.border',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    padding: 'space.150',
  }),
};

export const timelineItemStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  paddingBlock: 'space.100',
  paddingInline: 'space.150',
});

export const auditEntryActiveStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.150',
});

export const auditEntryRevokedStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.sunken',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.100',
  padding: 'space.150',
});

export const statusPillStyles = {
  danger: xcss({
    backgroundColor: 'color.background.danger',
    borderRadius: 'border.radius.100',
    paddingBlock: 'space.025',
    paddingInline: 'space.075',
    maxWidth: '100%',
  }),
  warning: xcss({
    backgroundColor: 'color.background.warning',
    borderRadius: 'border.radius.100',
    paddingBlock: 'space.025',
    paddingInline: 'space.075',
    maxWidth: '100%',
  }),
  success: xcss({
    backgroundColor: 'color.background.success',
    borderRadius: 'border.radius.100',
    paddingBlock: 'space.025',
    paddingInline: 'space.075',
    maxWidth: '100%',
  }),
  information: xcss({
    backgroundColor: 'color.background.information',
    borderRadius: 'border.radius.100',
    paddingBlock: 'space.025',
    paddingInline: 'space.075',
    maxWidth: '100%',
  }),
  neutral: xcss({
    backgroundColor: 'color.background.neutral.subtle',
    borderRadius: 'border.radius.100',
    paddingBlock: 'space.025',
    paddingInline: 'space.075',
    maxWidth: '100%',
  }),
};

export const statusPillTextColors = {
  danger: 'color.text.danger',
  warning: 'color.text.warning',
  success: 'color.text.success',
  information: 'color.text.information',
  neutral: 'color.text.subtle',
};
