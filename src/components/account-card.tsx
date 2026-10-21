"use client";

import React, { type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ACCOUNT_TYPE_LABELS, formatCurrency } from "@/lib/format";

export type AccountAction = "adjust" | "reconcile" | "rename" | "archive";
type Action = { label: string; onSelect: () => void; disabled?: boolean };

export function AccountActionsMenu({ name, actions }: { name: string; actions: Action[] }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={<Button type="button" variant="ghost" size="icon" className="account-menu-trigger" aria-label={`Acciones de ${name}`} />}>
        <MoreHorizontal aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={6} className="account-menu-positioner">
          <Menu.Popup className="account-actions-menu" aria-label={`Acciones de ${name}`}>
            {actions.map(action => <Menu.Item key={action.label} disabled={action.disabled} onClick={action.onSelect} className="account-menu-item">{action.label}</Menu.Item>)}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function AccountCard({ account, renderOpen, onAction, archivePending }: {
  account: { name: string; type: "bank" | "wallet" | "cash" | "credit_card"; currency: string; balance: string };
  renderOpen: (children: ReactNode) => ReactNode;
  onAction: (action: AccountAction) => void;
  archivePending?: boolean;
}) {
  const actions: Action[] = [];
  if (account.type !== "credit_card") actions.push(
    { label: "Ajustar saldo", onSelect: () => onAction("adjust") },
    { label: "Reconciliar", onSelect: () => onAction("reconcile") },
  );
  actions.push(
    { label: "Editar", onSelect: () => onAction("rename") },
    { label: "Archivar", onSelect: () => onAction("archive"), disabled: archivePending },
  );
  return (
    <Card className="glass-panel account-overview-card">
      <CardContent className="account-overview-content">
        <div className="account-card-heading">
          {renderOpen(<><strong>{account.name}</strong><span>{ACCOUNT_TYPE_LABELS[account.type]} · {account.currency}</span></>)}
          <AccountActionsMenu name={account.name} actions={actions} />
        </div>
        <div className="account-overview-balance"><p>{formatCurrency(account.balance, account.currency)}</p>{account.type === "credit_card" && <p className="text-xs text-muted-foreground">deuda</p>}</div>
      </CardContent>
    </Card>
  );
}
