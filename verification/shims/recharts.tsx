// LOCAL VERIFICATION SHIM — recharts is not installable offline. Charts render as a labelled
// placeholder that reports how many data points the real chart would receive.
import { createElement, Fragment } from 'react';

const Chart = (name: string) => ({ data, children }: any) =>
  createElement('div', {
    'data-shim-chart': name,
    'data-points': Array.isArray(data) ? data.length : 0,
    style: { height: '100%', minHeight: 120, border: '1px dashed rgba(0,229,255,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'monospace', fontSize: 11, color: '#5f727b' },
  }, `[recharts shim] ${name}: ${Array.isArray(data) ? data.length : 0} points`);

export const ResponsiveContainer = ({ children }: any) => createElement(Fragment, null, children);
export const AreaChart = Chart('AreaChart');
export const BarChart = Chart('BarChart');
const Nothing = () => null;
export const Area = Nothing;
export const Bar = ({ children }: any) => createElement(Fragment, null, children);
export const CartesianGrid = Nothing;
export const Cell = Nothing;
export const LabelList = Nothing;
export const Tooltip = Nothing;
export const XAxis = Nothing;
export const YAxis = Nothing;
