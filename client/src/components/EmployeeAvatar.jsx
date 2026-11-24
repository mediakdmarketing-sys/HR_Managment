import Avatar from "./Avatar";
import { useEmployeePhoto } from "../utils/employeePhotos";

const SIZES = { sm: "h-8 w-8 text-sm", md: "h-10 w-10 text-base", lg: "h-24 w-24 text-3xl" };

// One employee's photo (or initial) at a fixed size, for lists and record headers.
export default function EmployeeAvatar({ id, name, size = "sm", decorative = true }) {
  const photo = useEmployeePhoto(id);
  return <Avatar name={name} photo={photo} decorative={decorative} className={`${SIZES[size]} rounded-full`} />;
}
