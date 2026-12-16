import { Navigate, useLocation } from "react-router-dom";
import { useHostelAuth } from "../../context/HostelAuthContext";
import LoadingSpinner from "../Shared/LoadingSpinner";

const STAFF_ROLES = new Set(["admin", "developer", "manager", "ops", "finance", "admin_viewer"]);

export default function ClientProtectedRoute({ children }) {
  const { client, authResolved } = useHostelAuth();
  const location = useLocation();

  if (!authResolved) return <LoadingSpinner fullscreen message="Authenticating..." />;

  if (!client) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (STAFF_ROLES.has(client.role)) {
    return <Navigate to="/admin" replace />;
  }
  return children;
}
