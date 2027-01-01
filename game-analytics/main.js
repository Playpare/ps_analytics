/**
 * The shell's entry point — the document at the root of the site.
 *
 * Import order is the contract. Chart.js has to be on `window` before the body
 * runs; that used to be guaranteed by the position of a <script src> tag, and
 * an import list is how that guarantee survives bundling.
 *
 * Every stylesheet and design script lives in design/ (see design/README.md).
 *
 * One shared module the reports import is deliberately ABSENT:
 *
 *   src/shared/snapshot.js  it has its own localStorage cache with a version
 *                           gate, a prefetch queue and an eviction policy.
 *                           Two cache layers over one payload is worse than
 *                           either alone. Still to reconcile.
 */

import '../design/hub/game-analytics.css';
/* dashboard-wide fonts, sizes and chart scale - colours untouched */
import '../design/shared/report-type.css';
/* the hub's own pages on the UA Report's design (sizes and shapes only) */
import '../design/hub/design.css';
/* the KPI monitoring cards on the Thresholds page */
import '../design/hub/kpi-thresholds.css';
import '../design/hub/data-health.css';
/* the KPI alert pop-up */
import '../design/hub/kpi-alerts.css';
/* the dashboard design (cards, icons, panels) for every hub page */
import '../design/hub/pro-theme.js';
/* the sign-in screen */
import '../design/hub/login.css';
/* one spacing and type scale for the dashboard's own pages; after every other
   hub stylesheet, so it has the last word */
import '../design/hub/polish.css';
/* one loading screen for every page: the Pulse logo + a Loading bar */
import { watchLoading } from '../design/shared/ps-loader.js';

import '../src/shared/chart.js';
import '../design/shared/chart-type.js';
import '../design/shared/chart-motion.js';
/* one look for the graphs on the dashboard's own pages: axes, legends, bars, lines */
import '../design/hub/axis.js';
import '../design/shared/spark-tip.js';   // the pop-up over a KPI card's small graph
/* Range + game dropdowns in the topbar use the UA-style rounded popup */
import '../src/shared/date-popup.js';
import '../src/shared/hover-hint.js';

import './game-analytics.legacy.js';
watchLoading();

/* the chat box in the corner. Off unless the dashboard was opened once with ?chat=on */
import '../chat/pulse-chat.js';
