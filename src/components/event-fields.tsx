import { FieldNote, SelectField, TextArea, TextField } from "./form";

type EventFieldsProps = {
  currency: string;
  /** Then Shopify sets the price, and the one here is only kept. */
  soldInShopify?: boolean;
  hosts: { id: string; name: string; title: string }[];
  event?: {
    title: string;
    slug: string;
    summary: string;
    description: string;
    location: string;
    price: number;
    status: string;
    hostIds: string[];
    /** Whether anyone has seats in one of its sessions. */
    booked: boolean;
  };
};

export function EventFields({
  currency,
  hosts,
  event,
  soldInShopify = false,
}: EventFieldsProps) {
  return (
    <>
      <TextField
        name="title"
        label="Title"
        defaultValue={event?.title}
        required
        maxLength={100}
      />
      <TextField
        name="slug"
        label="Web address"
        hint="Leave it empty to make one from the title."
        defaultValue={event?.slug}
        maxLength={60}
        autoCapitalize="none"
        spellCheck={false}
      />
      <TextField
        name="summary"
        label="Summary"
        hint="One line, shown in the list of events."
        defaultValue={event?.summary}
        maxLength={160}
      />
      <TextArea
        name="description"
        label="Description"
        defaultValue={event?.description}
        maxLength={5000}
        rows={6}
      />
      <TextField
        name="location"
        label="Location"
        defaultValue={event?.location}
        maxLength={200}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        {soldInShopify ? (
          <div className="grid content-start gap-1.5">
            <p className="text-sm font-medium">Price per seat</p>
            <p className="text-soft">Set in Shopify</p>
            <input type="hidden" name="price" value={event?.price ?? 0} />
          </div>
        ) : (
          <TextField
            name="price"
            label={`Price per seat (${currency})`}
            hint="Use 0 for a free event."
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            defaultValue={event?.price ?? 0}
            required
          />
        )}
        <SelectField
          name="status"
          label="Visibility"
          hint={
            event?.booked
              ? "People who booked keep their bookings, also if it’s a draft."
              : undefined
          }
          defaultValue={event?.status ?? "draft"}
        >
          <option value="draft">Draft: only staff can see it</option>
          <option value="published">Published: open for booking</option>
        </SelectField>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">Hosts</legend>
        {hosts.length === 0 && (
          <p className="text-sm text-soft">
            Add people under Hosts first, then assign them here.
          </p>
        )}
        {hosts.map((host) => (
          <label key={host.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="hostIds"
              value={host.id}
              defaultChecked={event?.hostIds.includes(host.id)}
              className="accent-curtain"
            />
            {host.name}
            {host.title && <span className="text-soft">{host.title}</span>}
          </label>
        ))}
        <FieldNote name="hostIds" />
      </fieldset>
    </>
  );
}
