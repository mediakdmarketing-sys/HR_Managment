import { useNavigate, useParams } from "react-router-dom";
import UserLayout from "../layouts/UserLayout";
import EmployeeEditForm from "../components/EmployeeEditForm";
import BackButton from "../components/ui/BackButton";
import PageHeader from "../components/ui/PageHeader";

// Direct link to editing an employee; the same form opens as a popup from Employee Management.
export default function EmployeeEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const back = () => navigate(`/employees/${id}`);
  return (
    <UserLayout>
      <div className="space-y-6">
        <BackButton to={`/employees/${id}`} label="details" />
        <PageHeader title="Edit employee" description="Change this employee's record." />
        <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200/70 sm:p-8">
          <EmployeeEditForm key={id} id={id} onSaved={back} onCancel={back} />
        </section>
      </div>
    </UserLayout>
  );
}
