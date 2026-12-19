import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "@/App";

describe("BurnBrake web app", () => {
  it("renders the Home landing page with headline and primary actions", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Stop runaway AI spend before billing" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open Console" }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("link", { name: "Read Docs" })).toBeInTheDocument();
  });

  it("renders the Docs page with proxy URL and API reference", () => {
    render(
      <MemoryRouter initialEntries={["/docs"]}>
        <App />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Docs" })).toBeInTheDocument();
    expect(screen.getAllByText("/proxy/v1/chat/completions").length).toBeGreaterThanOrEqual(1);
  });
});
