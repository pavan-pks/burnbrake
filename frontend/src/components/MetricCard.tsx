type MetricCardProps = {
  label: string;
  value: string;
  sub?: string;
  accent?: "cyan" | "lime" | "coral";
};

export default function MetricCard({ label, value, sub, accent = "cyan" }: MetricCardProps) {
  return (
    <div className={`metric-card ${accent} rise-in`}>
      <div className="metric-label">{label}</div>
      <div className="metric-value numeric">{value}</div>
      {sub && <div className="metric-sub">{sub}</div>}
    </div>
  );
}
