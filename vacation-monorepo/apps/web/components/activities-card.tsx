"use client";

import { Check, CloudSun, House, Plus, Sun, Ticket } from "lucide-react";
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
      step={3}
      label="Activities"
      title={`Things to do${lockedCount > 0 ? ` · ${lockedCount} added` : ""}`}
      hint="Optional. Best matches first: add the ones you'd like to book with your trip."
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
                    {activity.neighborhood} · about {activity.durationHours}h ·{" "}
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
                    variant={locked ? "default" : "outline"}
                    size="sm"
                    className={styles.lockButton}
                    onClick={() => onToggleActivityLock(activity.id)}
                    aria-pressed={locked}
                    aria-label={locked ? `Unlock ${activity.name}` : `Lock ${activity.name}`}
                  >
                    {locked ? <Check /> : <Plus />}
                    {locked ? "Added" : "Add"}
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
