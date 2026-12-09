import type { ReactNode } from "react";

type PageHeadingProps = {
  title: string;
  description?: ReactNode;
  eyebrow?: string;
  actions?: ReactNode;
};

export default function PageHeading({
  title,
  description,
  eyebrow,
  actions,
}: PageHeadingProps) {
  return (
    <header className="page-title-header">
      <div className="page-title-copy">
        {eyebrow && <span className="page-title-eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-title-actions">{actions}</div>}
    </header>
  );
}
