import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import superjson from "superjson";
import { ShippingKeyGate } from "../components/ShippingKeyGate";
describe("Password lock screen", () => {
  afterEach(cleanup);
  it("keeps content unmounted until the cookie session is confirmed, then relocks on expiry", async () => {
    let authenticated = false;
    const testPassword = "TEST-ONLY-CLIENT-KEY";
    spyOn(globalThis, "fetch").and.callFake(async (url, init) => {
      if (String(url).endsWith("access-login")) {
        expect(superjson.parse<any>(String(init?.body))).toEqual({ password: testPassword });
        authenticated = true;
        return new Response(superjson.stringify({ authenticated: true, role: "manager" }));
      }
      return authenticated ? new Response(superjson.stringify({ authenticated: true, role: "manager", expiresAt: new Date(Date.now() + 3600000).toISOString() })) : new Response(superjson.stringify({ error: "請登入" }), { status: 401 });
    });
    render(<QueryClientProvider client={new QueryClient()}><ShippingKeyGate><div>PRIVATE-QUERY-CONTENT</div></ShippingKeyGate></QueryClientProvider>);
    expect(screen.queryByText("PRIVATE-QUERY-CONTENT")).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("密碼")).toBeTruthy());
    const input = screen.getByLabelText("密碼") as HTMLInputElement;
    expect(input.value).toBe(""); expect(input.type).toBe("password");
    fireEvent.change(input, { target: { value: testPassword } });
    fireEvent.click(screen.getByRole("button", { name: "登入" }));
    await waitFor(() => expect(screen.getByText("PRIVATE-QUERY-CONTENT")).toBeTruthy());
    fireEvent(window, new window.Event("shipping-session-expired"));
    await waitFor(() => expect(screen.getByLabelText("密碼")).toBeTruthy());
    expect(screen.queryByText("PRIVATE-QUERY-CONTENT")).toBeNull();
    expect((screen.getByLabelText("密碼") as HTMLInputElement).value).toBe("");
  });
});
