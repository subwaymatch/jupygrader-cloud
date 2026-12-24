import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth__inner">
        {/* A plain link: see SECRET_PATH in lib/server/security-headers.ts. */}
        <a href="/login" className="auth__brand" style={{ color: "inherit", textDecoration: "none" }}>
          <Logo size={30} animated />
        </a>
        {children}
      </div>
    </div>
  );
}
