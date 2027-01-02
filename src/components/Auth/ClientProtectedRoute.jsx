import { useEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useHostelAuth } from "../../context/HostelAuthContext";
import LoadingSpinner from "../Shared/LoadingSpinner";

const STAFF_ROLES = new Set(["admin", "developer", "manager", "ops", "finance", "admin_viewer"]);
const POPPINS_LINK_ID = "andes-client-poppins-font";

export default function ClientProtectedRoute({ children }) {
  const { client, authResolved } = useHostelAuth();
  const location = useLocation();

  useEffect(() => {
    if (typeof document === "undefined" || document.getElementById(POPPINS_LINK_ID)) return;
    const link = document.createElement("link");
    link.id = POPPINS_LINK_ID;
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap";
    document.head.appendChild(link);
  }, []);

  if (!authResolved) return <LoadingSpinner fullscreen message="Authenticating..." />;

  if (!client) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (STAFF_ROLES.has(client.role)) {
    return <Navigate to="/admin" replace />;
  }
  return children;
}
