"use client";
import React from "react";

import type { FeatureClient } from "@/features/shared/client";
import type { inferRouterInputs } from "@trpc/server";
import type { AppRouter } from "@/server/trpc/router";
import type { getOverview } from "@/server/services/overview";
import { RuleReview } from "@/features/rules/review";
import { useState, useRef } from "react";
import { Bell, Clock3, EyeOff } from "lucide-react";
import { toast } from "sonner";

import { buildMovementFromNotification } from "@/lib/offline/notification-review";
import { IndexedDbOutboxRepository } from "@/lib/offline/outbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { useNotificationInbox } from "./use-inbox";
import { type NotificationCandidate } from "@/lib/offline/notifications";
import { isCapacitorClient } from "@/lib/offline/submit";
import { NotificationCapture } from "@/lib/offline/notification-capture";

export type NotificationOverview = Pick<
  Awaited<ReturnType<typeof getOverview>>,
  "accounts" | "buckets"
>;
type CreateInput = inferRouterInputs<AppRouter>["movement"]["create"];
export function NotificationReviewPage({
  overview,
  create,
  client,
  allowOfflineQueue = true,
  ownerUserId,
}: {
  overview: { data?: NotificationOverview | null };
  create: {
    mutateAsync: (input: CreateInput) => Promise<unknown>;
    isPending: boolean;
  };
  client: FeatureClient;
  allowOfflineQueue?: boolean;
  ownerUserId?: string;
}) {
  const reviewRequests = useRef(new Map<string, string>());
  const [ruleDecision, setRuleDecision] = useState<Awaited<
    ReturnType<FeatureClient["rulesPreview"]>
  > | null>(null);
  const { candidates, loading, refresh, updateStatus, markConfirmed } =
    useNotificationInbox();
  const [reviewing, setReviewing] = useState<NotificationCandidate | null>(
    null,
  );
  const [reviewAmount, setReviewAmount] = useState("");
  const [reviewCurrency, setReviewCurrency] = useState<"ARS" | "USD" | "">("");
  const [movementType, setMovementType] = useState<
    "income" | "expense" | "transfer" | "credit_payment"
  >("expense");
  const [accountFromId, setAccountFromId] = useState("");
  const [accountToId, setAccountToId] = useState("");
  const [bucketId, setBucketId] = useState("");
  const [description, setDescription] = useState("");
  const [sharedExpense, setSharedExpense] = useState(false);
  const [sharedWith, setSharedWith] = useState("");
  const [myShare, setMyShare] = useState("");
  async function confirmReview(ruleChoice?: "apply" | "bypass") {
    if (!reviewing) return;
    try {
      if (!reviewCurrency) throw new Error("Elegí la moneda del movimiento");
      if (movementType === "expense" && sharedExpense) {
        if (!bucketId)
          throw new Error("Elegí una categoría para el gasto compartido");
        if (!sharedWith.trim())
          throw new Error("A recuperar de es obligatorio");
        if (!myShare.trim()) throw new Error("Mi parte es obligatoria");
      }
      const selectedAccount = (overview.data?.accounts ?? []).find(
        (account) => account.id === accountFromId,
      );
      const reviewed = buildMovementFromNotification({
        notificationId: reviewing.id,
        amount: reviewAmount,
        currency: reviewCurrency,
        occurredAt: reviewing.occurredAt,
        type: movementType,
        accountFromId: movementType === "income" ? undefined : accountFromId,
        accountToId:
          movementType === "income" ||
          movementType === "transfer" ||
          movementType === "credit_payment"
            ? accountToId
            : undefined,
        accountIsCreditCard:
          movementType === "expense" && selectedAccount?.type === "credit_card",
        bucketId:
          movementType === "expense" ? bucketId || undefined : undefined,
        description,
        sharedWith:
          movementType === "expense" && sharedExpense
            ? sharedWith.trim() || undefined
            : undefined,
        bucketAmount:
          movementType === "expense" && sharedExpense
            ? myShare.trim() || undefined
            : undefined,
      });
      const clientMutationId =
        /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
          reviewing.id,
        )
          ? reviewing.id
          : (reviewRequests.current.get(reviewing.id) ?? crypto.randomUUID());
      reviewRequests.current.set(reviewing.id, clientMutationId);
      const payload = {
        ...reviewed,
        origin: "notification" as const,
        clientMutationId,
        ...(ruleChoice === "bypass"
          ? { ruleMode: "bypass" as const }
          : ruleChoice === "apply"
            ? {
                confirmedRuleId: ruleDecision?.chosen?.id,
                confirmedRuleVersion: ruleDecision?.chosen?.version,
              }
            : {}),
      };
      const online = typeof navigator === "undefined" || navigator.onLine;
      if (online) {
        try {
          await create.mutateAsync(
            payload as Parameters<typeof create.mutateAsync>[0],
          );
        } catch (err) {
          if (
            err instanceof Error &&
            err.message.includes("Regla pendiente de revisión")
          ) {
            setRuleDecision(await client.rulesPreview(payload));
            return;
          }
          throw err;
        }
      } else {
        if (!allowOfflineQueue) {
          toast.info(
            "Sin conexión: la notificación sigue guardada. Confirmala cuando vuelva internet.",
          );
          return;
        }
        if (!ownerUserId?.trim()) {
          throw new Error("Se requiere una sesión autenticada para guardar el movimiento.");
        }
        await new IndexedDbOutboxRepository().enqueue({
          clientMutationId,
          payload,
          createdAt: new Date().toISOString(),
        }, ownerUserId);
      }
      await markConfirmed(reviewing.id);
      setReviewing(null);
      setRuleDecision(null);
      setDescription("");
      setSharedExpense(false);
      setSharedWith("");
      setMyShare("");
      await refresh();
      toast.success(
        online ? "Movimiento confirmado" : "Guardado para sincronizar",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo confirmar",
      );
    }
  }

  function startReview(candidate: NotificationCandidate) {
    setReviewing(candidate);
    setRuleDecision(null);
    setReviewAmount(candidate.amount);
    setReviewCurrency(candidate.currency ?? "");
    setMovementType(
      candidate.direction === "income" || candidate.direction === "transfer"
        ? candidate.direction
        : "expense",
    );
    setAccountFromId("");
    setAccountToId("");
    setBucketId("");
    setDescription(candidate.merchant ?? "");
    setSharedExpense(false);
    setSharedWith("");
    setMyShare("");
  }

  const accounts = overview.data?.accounts ?? [];
  const buckets = overview.data?.buckets ?? [];
  const compatibleAccounts = accounts.filter(
    (account) => account.currency === reviewCurrency,
  );
  const compatibleBuckets = buckets.filter(
    (bucket) => !bucket.isPaymentBucket && bucket.currency === reviewCurrency,
  );

  return (
    <div className="flex flex-col gap-6">
      {ruleDecision && (
        <RuleReview
          decision={ruleDecision}
          onApply={() => void confirmReview("apply")}
          onBypass={() => void confirmReview("bypass")}
          onCancel={() => setRuleDecision(null)}
        />
      )}
      <div>
        <p className="text-sm font-medium text-primary">Revisión inteligente</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Bell className="size-6" /> Notificaciones
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Revisá los pagos detectados antes de convertirlos en movimientos.
        </p>
        {isCapacitorClient() && (
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            onClick={() =>
              void NotificationCapture.openNotificationAccessSettings()
            }
          >
            Activar lectura de notificaciones
          </Button>
        )}
      </div>

      {!isCapacitorClient() ? (
        <p className="text-sm text-muted-foreground">
          La bandeja está disponible en la app móvil.
        </p>
      ) : loading ? (
        <p className="text-sm text-muted-foreground">Cargando detecciones...</p>
      ) : candidates.length === 0 ? (
        <Card className="glass-panel">
          <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
            <Bell className="size-8 text-muted-foreground" />
            <p className="font-medium">No hay notificaciones para revisar</p>
            <p className="text-sm text-muted-foreground">
              Cuando detectemos un pago, va a aparecer acá.
            </p>
          </CardContent>
        </Card>
      ) : (
        <section className="space-y-3" aria-label="Notificaciones para revisar">
          {candidates.map((candidate) => (
            <Card key={candidate.id} className="glass-panel border-primary/30">
              <CardContent className="space-y-4 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">Pago detectado</p>
                    <p className="text-sm text-muted-foreground">
                      {candidate.merchant || "Comercio no identificado"}
                    </p>
                  </div>
                  <p className="shrink-0 text-lg font-semibold tabular-nums text-primary">
                    {candidate.amount && candidate.currency
                      ? formatCurrency(candidate.amount, candidate.currency)
                      : "Importe / moneda por revisar"}
                  </p>
                </div>
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>Fuentes: {candidate.sources.join(" + ")}</p>
                  <p>
                    {new Date(candidate.occurredAt).toLocaleString("es-AR")}
                  </p>
                  <p className="whitespace-pre-line break-words">
                    {candidate.rawText ??
                      "El texto original ya no está disponible. Podés revisar y completar los datos del movimiento."}
                  </p>
                  {candidate.confidence === "low" && (
                    <p className="text-sm text-amber-600">
                      Revisá los datos detectados antes de confirmar.
                    </p>
                  )}
                </div>
                {reviewing?.id === candidate.id ? (
                  <div className="space-y-3 rounded-xl border border-primary/30 bg-background/30 p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-2">
                        <Label htmlFor={`notification-amount-${candidate.id}`}>
                          Importe
                        </Label>
                        <Input
                          id={`notification-amount-${candidate.id}`}
                          inputMode="decimal"
                          value={reviewAmount}
                          onChange={(event) =>
                            setReviewAmount(event.target.value)
                          }
                        />
                      </div>
                      <div className="flex flex-col gap-2">
                        <Label
                          htmlFor={`notification-currency-${candidate.id}`}
                        >
                          Moneda
                        </Label>
                        <select
                          className="h-11 rounded-xl border border-input bg-background/40 px-3 text-sm"
                          id={`notification-currency-${candidate.id}`}
                          value={reviewCurrency}
                          onChange={(event) => {
                            setReviewCurrency(
                              event.target.value as "ARS" | "USD" | "",
                            );
                            setAccountFromId("");
                            setAccountToId("");
                            setBucketId("");
                          }}
                        >
                          <option value="">Revisá la moneda</option>
                          <option value="ARS">ARS</option>
                          <option value="USD">USD</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-2">
                        <Label htmlFor={`notification-type-${candidate.id}`}>
                          Tipo de movimiento
                        </Label>
                        <select
                          id={`notification-type-${candidate.id}`}
                          className="h-11 rounded-xl border border-input bg-background/40 px-3 text-sm"
                          value={movementType}
                          onChange={(event) =>
                            setMovementType(
                              event.target.value as typeof movementType,
                            )
                          }
                        >
                          <option value="expense">Gasto</option>
                          <option value="income">Ingreso</option>
                          <option value="transfer">Transferencia</option>
                          <option value="credit_payment">
                            Pago de tarjeta
                          </option>
                        </select>
                      </div>
                      {movementType === "income" ? (
                        <div className="flex flex-col gap-2">
                          <Label
                            htmlFor={`notification-account-to-${candidate.id}`}
                          >
                            Cuenta destino
                          </Label>
                          <select
                            id={`notification-account-to-${candidate.id}`}
                            className="h-11 rounded-xl border border-input bg-background/40 px-3 text-sm"
                            value={accountToId}
                            onChange={(event) =>
                              setAccountToId(event.target.value)
                            }
                          >
                            <option value="">Elegí una cuenta</option>
                            {compatibleAccounts
                              .filter(
                                (account) => account.type !== "credit_card",
                              )
                              .map((account) => (
                                <option key={account.id} value={account.id}>
                                  {account.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <Label
                            htmlFor={`notification-account-from-${candidate.id}`}
                          >
                            Cuenta / tarjeta
                          </Label>
                          <select
                            id={`notification-account-from-${candidate.id}`}
                            className="h-11 rounded-xl border border-input bg-background/40 px-3 text-sm"
                            value={accountFromId}
                            onChange={(event) =>
                              setAccountFromId(event.target.value)
                            }
                          >
                            <option value="">Elegí una cuenta</option>
                            {compatibleAccounts.map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                    {movementType === "transfer" ||
                    movementType === "credit_payment" ? (
                      <div className="flex flex-col gap-2">
                        <Label
                          htmlFor={`notification-account-destination-${candidate.id}`}
                        >
                          {movementType === "transfer"
                            ? "Cuenta destino"
                            : "Tarjeta"}
                        </Label>
                        <select
                          id={`notification-account-destination-${candidate.id}`}
                          className="h-11 rounded-xl border border-input bg-background/40 px-3 text-sm"
                          value={accountToId}
                          onChange={(event) =>
                            setAccountToId(event.target.value)
                          }
                        >
                          <option value="">Elegí una cuenta</option>
                          {compatibleAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                    {movementType === "expense" && (
                      <>
                        <div className="flex flex-col gap-2">
                          <Label
                            htmlFor={`notification-bucket-${candidate.id}`}
                          >
                            Bucket / categoría
                          </Label>
                          <select
                            id={`notification-bucket-${candidate.id}`}
                            className="h-11 rounded-xl border border-input bg-background/40 px-3 text-sm"
                            value={bucketId}
                            onChange={(event) =>
                              setBucketId(event.target.value)
                            }
                          >
                            <option value="">Sin bucket</option>
                            {compatibleBuckets.map((bucket) => (
                              <option key={bucket.id} value={bucket.id}>
                                {bucket.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-input bg-background/30 px-3 text-sm">
                          <input
                            type="checkbox"
                            checked={sharedExpense}
                            onChange={(event) => {
                              setSharedExpense(event.target.checked);
                              if (!event.target.checked) {
                                setSharedWith("");
                                setMyShare("");
                              }
                            }}
                            className="size-4 accent-primary"
                          />
                          <span>Es un gasto compartido</span>
                        </label>
                        {sharedExpense && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="flex flex-col gap-2">
                              <Label
                                htmlFor={`notification-shared-with-${candidate.id}`}
                              >
                                A recuperar de
                              </Label>
                              <Input
                                id={`notification-shared-with-${candidate.id}`}
                                value={sharedWith}
                                onChange={(event) =>
                                  setSharedWith(event.target.value)
                                }
                                required
                              />
                            </div>
                            <div className="flex flex-col gap-2">
                              <Label
                                htmlFor={`notification-my-share-${candidate.id}`}
                              >
                                Mi parte
                              </Label>
                              <Input
                                id={`notification-my-share-${candidate.id}`}
                                inputMode="decimal"
                                value={myShare}
                                onChange={(event) =>
                                  setMyShare(event.target.value)
                                }
                                required
                              />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                    <div className="flex flex-col gap-2">
                      <Label
                        htmlFor={`notification-description-${candidate.id}`}
                      >
                        Descripción
                      </Label>
                      <Input
                        id={`notification-description-${candidate.id}`}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        placeholder="Qué fue este movimiento"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        disabled={create.isPending}
                        onClick={() => void confirmReview()}
                      >
                        {create.isPending
                          ? "Guardando..."
                          : "Confirmar movimiento"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setReviewing(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    className="gap-2"
                    onClick={() => startReview(candidate)}
                  >
                    <Bell className="size-4" /> Completar movimiento
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="gap-2"
                    onClick={() => void updateStatus(candidate.id, "deferred")}
                  >
                    <Clock3 className="size-4" /> Más tarde
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="gap-2"
                    onClick={() => void updateStatus(candidate.id, "ignored")}
                  >
                    <EyeOff className="size-4" /> Ignorar
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
