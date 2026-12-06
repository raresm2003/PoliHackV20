"use client";

import { CloudSun, House, Lock, LockOpen, Sun, Ticket } from "lucide-react";
import { SlotCard, type SlotCardProps } from "@/components/slot-card";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/workspace-ops";
import { cn } from "@/lib/utils";
import { activitiesCard as styles } from "@/styles/trip.styles";

const WEATHER = {
  indoor: { label: "Indoor", icon: House },
  outdoor: { label: "Outdoor", icon: Sun },
  both: { label: "Any weather", icon: CloudSun },
} as const;

/**
 * The city's top activities for this traveller, best match first. Each one
 * can be locked on its own: locked activities survive rerolls and go to checkout.
 */
export function ActivitiesCard({ workspace, resyncing, onToggleActivityLock }: SlotCardProps) {
  const { items } = workspace.slots.activities;
  const lockedCount = items.filter((item) => item.locked).length;

  return (
    <SlotCard
      icon={Ticket}
      label="Activities"
      title={`Top ${items.length} things to do${lockedCount > 0 ? ` · ${lockedCount} locked` : ""}`}
      locked={false}
      resyncing={resyncing}
      feedback={null}
      tray={
        <ol className={styles.list} aria-label="Activities, best match first">
          {items.map((activity, index) => {
            const weather = WEATHER[activity.weatherFriendly];
            const locked = Boolean(activity.locked);
            return (
              <li
                key={activity.id}
                className={cn(styles.item, locked && styles.itemLocked)}
                title={activity.description}
                data-locked={locked || undefined}
              >
                <span className={cn(styles.rank, locked && styles.rankLocked)} aria-hidden>
                  {index + 1}
                </span>
                <span className={styles.body}>
                  <span className={styles.name}>{activity.name}</span>
                  <span className={styles.meta}>
                    <weather.icon className={styles.metaIcon} />
                    {activity.neighborhood} · {activity.durationHours}h ·{" "}
                    {weather.label}
                  </span>
                </span>
                <span className={styles.price}>
                  {activity.estimatedPrice === 0
                    ? "Free"
                    : formatMoney(activity.estimatedPrice, activity.currency)}
                </span>
                {onToggleActivityLock && (
                  <Button
                    type="button"
                    variant={locked ? "default" : "ghost"}
                    size="icon-sm"
                    className={styles.lockButton}
                    onClick={() => onToggleActivityLock(activity.id)}
                    aria-pressed={locked}
                    aria-label={locked ? `Unlock ${activity.name}` : `Lock ${activity.name}`}
                  >
                    {locked ? <Lock /> : <LockOpen />}
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      }
    />
  );
}
