import { cn } from "@/lib/utils";

export interface DashboardChartProps {
  title: string;
  color: string;
  percentage: number;
  sparkline?: number[];
}

export function DashboardChart({ title, color, percentage, sparkline }: DashboardChartProps) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="text-2xl font-bold">{percentage}%</p>
    </div>
  );
}

export interface DashboardStatusProps {
  title: string;
  value: string;
  subtitle: string;
}

export function DashboardStatus({ title, value, subtitle }: DashboardStatusProps) {
  return (
    <div className="p-4 rounded-lg border border-border bg-card">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      <p className="text-3xl font-bold">{value}</p>
      <p className="text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}
