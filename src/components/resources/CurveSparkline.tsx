import { getCurveDefinition } from '@/engine/resourceCurves';
import type { ResourceCurveId } from '@/types/domain';

interface CurveSparklineProps {
  curveId?: ResourceCurveId;
  width?: number;
  height?: number;
  className?: string;
}

/**
 * Compact inline SVG sparkline preview of a 21-point Primavera P6 resource curve.
 */
export function CurveSparkline({
  curveId = 'linear',
  width = 56,
  height = 20,
  className = '',
}: CurveSparklineProps) {
  const def = getCurveDefinition(curveId);
  const max = Math.max(...def.points, 1);
  const pad = 2;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;

  const coords = def.points.map((pt, i) => {
    const x = pad + (i / 20) * innerW;
    const y = pad + innerH - (pt / max) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaPath = `M ${pad},${pad + innerH} L ${coords.join(' L ')} L ${pad + innerW},${pad + innerH} Z`;
  const linePath = `M ${coords.join(' L ')}`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`shrink-0 rounded bg-app-surface-alt border border-app-border ${className}`}
      aria-label={def.labelEn}
    >
      <path d={areaPath} fill="currentColor" className="text-brand/20" />
      <path d={linePath} fill="none" stroke="currentColor" strokeWidth={1.5} className="text-brand" />
    </svg>
  );
}
