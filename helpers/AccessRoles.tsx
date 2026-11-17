// Shared (frontend + backend). Role ranking and labels only — never secrets.
export namespace AccessRoles {
  export type Role = "user" | "manager" | "admin";
  export type ManagedRole = "user" | "manager";
  const rank: Record<Role, number> = { user: 1, manager: 2, admin: 3 };
  export const labels: Record<Role, string> = { user: "使用者", manager: "主管", admin: "管理員" };
  /** 4–8 digits. Applies to the user and manager passwords. */
  export const passwordPattern = /^\d{4,8}$/;
  export function allows(role: Role | null | undefined, minimum: Role): boolean {
    return !!role && rank[role] >= rank[minimum];
  }
  export function isRole(value: unknown): value is Role {
    return value === "user" || value === "manager" || value === "admin";
  }
}
