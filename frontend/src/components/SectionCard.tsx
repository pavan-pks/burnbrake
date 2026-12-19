import { type ReactNode } from "react";

type SectionCardProps = {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
};

export default function SectionCard({ title, subtitle, right, children }: SectionCardProps) {
  return (
    <section className="card stack rise-in">
      <div className="row-between">
        <div>
          <h3>{title}</h3>
          {subtitle && (
            <p style={{ fontSize: "0.82rem", marginTop: 2 }}>{subtitle}</p>
          )}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
