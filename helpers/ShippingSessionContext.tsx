import { createContext } from "react";
import type { AccessRoles } from "./AccessRoles";
export const ShippingSessionContext = createContext<{ logout: () => Promise<void>; role: AccessRoles.Role } | null>(null);
