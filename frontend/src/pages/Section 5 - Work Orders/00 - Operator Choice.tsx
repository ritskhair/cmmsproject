import { Link } from "react-router-dom";
import PageHeading from "../../component/PageHeading";

export default function OperatorChoice() {
  return (
    <section className="operator-choice-page">
      <div className="operator-choice-card">
        <PageHeading
          title="Emergency Work Order"
          eyebrow="Production Operator"
          description="Pilih aktivitas yang ingin Anda lakukan pada sistem EWO."
        />
        <div className="operator-choice-actions">
          <Link className="operator-choice-button operator-choice-primary" to="/operator/request">
            Request EWO
          </Link>
          <Link className="operator-choice-button operator-choice-secondary" to="/operator/approve">
            Approve EWO
          </Link>
        </div>
      </div>
    </section>
  );
}
