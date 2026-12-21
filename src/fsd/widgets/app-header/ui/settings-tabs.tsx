import Link from "next/link";
import { cn } from "@/fsd/shared/lib/class-name";
import { accountPath } from "@/fsd/shared/routes/account";
import { billingPath } from "@/fsd/shared/routes/billing";
import { devicesPath } from "@/fsd/shared/routes/devices";
import { usagePath } from "@/fsd/shared/routes/usage";

const tabs = [
  { id: "account", label: "Account", href: accountPath() },
  { id: "devices", label: "Devices", href: devicesPath() },
  { id: "usage", label: "Usage", href: usagePath() },
  { id: "billing", label: "Billing", href: billingPath() },
] as const;

export type SettingsTab = (typeof tabs)[number]["id"];

export function SettingsTabs({ active, restricted }: { active: SettingsTab; restricted: boolean }) {
  const visibleTabs = restricted ? tabs.filter(({ id }) => id === "account" || id === "billing") : tabs;
  return (
    <nav aria-label="Settings" className="border-t border-rule">
      <div className="mx-auto flex w-full max-w-app gap-5 overflow-x-auto px-5 scrollbar-none">
        {visibleTabs.map(({ id, label, href }) => (
          <Link
            key={id}
            href={href}
            aria-current={id === active ? "page" : undefined}
            className={cn(
              "shrink-0 border-b-2 border-transparent py-2.5 text-quiet hover:text-ink",
              id === active && "border-ink font-medium text-ink",
            )}
          >
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
