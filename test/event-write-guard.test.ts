import { describe, expect, it } from "vitest";
import { oneCallAtATime, type CalendarClient } from "../src/providers/calendar-client";
import { EventWriteRefused, writeRefusal, type WriteTarget } from "../src/providers/event-write";

const USER_EVENT: WriteTarget = {
  cancelled: false,
  isBlock: false,
  isSeriesMaster: false,
  hasOtherAttendees: false,
};

describe("writeRefusal", () => {
  it("lets a plain user event change", () => {
    expect(writeRefusal(USER_EVENT)).toBeNull();
  });

  it("refuses a block even when it also looks like a user's meeting", () => {
    expect(writeRefusal({ ...USER_EVENT, isBlock: true, hasOtherAttendees: true })).toBe(
      "slotmirror_block",
    );
  });

  it("refuses a series master, an event with attendees and a cancelled event", () => {
    expect(writeRefusal({ ...USER_EVENT, isSeriesMaster: true })).toBe("series_master");
    expect(writeRefusal({ ...USER_EVENT, hasOtherAttendees: true })).toBe("has_attendees");
    expect(writeRefusal({ ...USER_EVENT, cancelled: true })).toBe("cancelled");
  });

  it("names only the code in the error message", () => {
    expect(new EventWriteRefused("has_attendees").message).toBe(
      "Event write refused: has_attendees",
    );
  });
});

describe("oneCallAtATime with event writes", () => {
  it("queues creates, updates and deletes like every other call", async () => {
    const order: string[] = [];
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const client = {
      batchLimit: 1,
      async createEvent() {
        order.push("create start");
        await blocked;
        order.push("create end");
        return { id: "c" };
      },
      async updateEvent() {
        order.push("update");
        return { id: "u" };
      },
      async deleteEvent() {
        order.push("delete");
      },
    } as unknown as CalendarClient;
    let queue: Promise<unknown> = Promise.resolve();
    const queued = oneCallAtATime(client, (call) => {
      const result = queue.then(call);
      queue = result.catch(() => undefined);
      return result;
    });

    const all = Promise.all([
      queued.createEvent?.("cal", {} as never, "k", "UTC"),
      queued.updateEvent?.("cal", "ev", {}, () => false, "UTC"),
      queued.deleteEvent?.("cal", "ev", () => false),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(["create start"]);
    release();
    await all;

    expect(order).toEqual(["create start", "create end", "update", "delete"]);
  });

  it("offers no event writes for a client without them", () => {
    const queued = oneCallAtATime({ batchLimit: 1 } as unknown as CalendarClient, (call) => call());
    expect(["createEvent", "updateEvent", "deleteEvent"].filter((name) => name in queued)).toEqual(
      [],
    );
  });
});
