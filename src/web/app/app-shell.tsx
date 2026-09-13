import { Boxes, LayoutDashboard, Menu, MessagesSquare, Radio, UserRoundCheck, UsersRound, X } from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

const navigation = [
  { label: "Overview", to: "/", icon: LayoutDashboard, end: true },
  { label: "Rooms", to: "/rooms", icon: MessagesSquare },
  { label: "Requests", to: "/requests", icon: UserRoundCheck },
  { label: "Participants", to: "/participants", icon: UsersRound },
];

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebar = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex h-16 items-center gap-3 border-b px-5">
        <div className="flex size-9 items-center justify-center rounded-lg bg-zinc-950 text-white"><Boxes className="size-5" /></div>
        <div>
          <p className="text-sm font-semibold">Agent Room</p>
          <p className="text-xs text-muted-foreground">Local control plane</p>
        </div>
      </div>
      <nav className="flex-1 space-y-1 p-3">
        {navigation.map(({ label, to, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end ?? false}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) => cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              isActive && "bg-zinc-100 text-foreground",
            )}
          >
            <Icon className="size-4" />{label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t p-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground"><Radio className="size-3.5 text-emerald-600" /> Admin bound to loopback</div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-zinc-50">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
          <aside className="relative h-full w-72 border-r shadow-xl">{sidebar}</aside>
          <Button variant="ghost" size="icon" className="absolute left-[18rem] top-3 text-white" onClick={() => setMobileOpen(false)}><X className="size-5" /></Button>
        </div>
      )}
      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center border-b bg-white/90 px-4 backdrop-blur lg:hidden">
          <Button variant="ghost" size="icon" onClick={() => setMobileOpen(true)}><Menu className="size-5" /></Button>
          <span className="ml-3 text-sm font-semibold">Agent Room</span>
        </header>
        <main className="mx-auto max-w-7xl p-5 sm:p-8"><Outlet /></main>
      </div>
    </div>
  );
}
