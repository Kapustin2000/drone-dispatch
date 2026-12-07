import { WorkCalendar } from '../domain/calendar.ts';
import { lateness } from './optimizer.ts';
import type { Order, OrderPlan, Plan, Scenario, Scheduler } from '../domain/types.ts';

export const PLACEHOLDER_DELIVERY_WORKING_DAYS = 3;

/**
 * Task A rule: an order goes out on the first working day it is ready
 * and arrives three working days after it is ready to ship.
 * Ignores drones entirely — it is a stand-in for the real planner (Task B).
 */
export const placeholderScheduler: Scheduler = {
  id: 'placeholder',
  label: 'Placeholder: +3 working days',
  plan(orders: Order[], scenario: Scenario): Plan {
    const cal = new WorkCalendar(scenario.holidayRegion);
    const plans: OrderPlan[] = orders.map((o) => {
      const deadline = cal.addWorkingDays(o.readyDate, scenario.promiseWorkingDays);
      const deliveryDate = cal.addWorkingDays(o.readyDate, PLACEHOLDER_DELIVERY_WORKING_DAYS);
      const onTime = deliveryDate <= deadline;
      return {
        orderId: o.id,
        shipDate: cal.nextWorkingDay(o.readyDate),
        shipMin: null,
        deliveryDate,
        deliveryMin: null,
        deadline,
        onTime,
        delayWorkingDays: lateness(cal, deadline, deliveryDate),
        tripId: null,
        droneId: null,
      };
    });
    return { scheduler: 'placeholder', scenario, orders: plans, trips: [], unplanned: [] };
  },
};
