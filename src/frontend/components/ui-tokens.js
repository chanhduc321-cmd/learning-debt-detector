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

export const kpiTileStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  paddingBlock: 'space.150',
  paddingInline: 'space.200',
});

export const kpiCardStyles = {
  neutral: xcss({
    width: '100%',
    minWidth: '170px',
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderColor: 'color.border',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    paddingBlock: 'space.150',
    paddingInline: 'space.200',
  }),
  warning: xcss({
    width: '100%',
    minWidth: '170px',
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderColor: 'color.border.warning',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    paddingBlock: 'space.150',
    paddingInline: 'space.200',
  }),
  danger: xcss({
    width: '100%',
    minWidth: '170px',
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderColor: 'color.border.danger',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    paddingBlock: 'space.150',
    paddingInline: 'space.200',
  }),
  success: xcss({
    width: '100%',
    minWidth: '170px',
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderColor: 'color.border.success',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    paddingBlock: 'space.150',
    paddingInline: 'space.200',
  }),
  information: xcss({
    width: '100%',
    minWidth: '170px',
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderColor: 'color.border.information',
    borderStyle: 'solid',
    borderWidth: 'border.width',
    borderRadius: 'border.radius.200',
    paddingBlock: 'space.150',
    paddingInline: 'space.200',
  }),
};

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

export const tableCardStyle = xcss({
  width: '100%',
  backgroundColor: 'elevation.surface',
  boxShadow: 'elevation.shadow.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius.200',
  padding: 'space.200',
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
