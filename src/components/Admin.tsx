import { uploadPhoto } from '../api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Save, ShieldCheck, Upload, X } from 'lucide-react';
import { api, errorMessage, formatDate, humanize, miles, patch, post } from '../api';
import type { Overview, Settings, Trip, User, Vehicle } from '../types';
import { Status } from '../App';

type VehicleDraft = Omit<Vehicle, 'id'> & { id?: string };
type UserDraft = Omit<User, 'id'> & { id?: string };
const adminTabs = ['vehicles', 'staff', 'reviewers', 'settings', 'notifications', 'audit'];
const emptyUser: UserDraft = {
  email: '',
  name: '',
  department: '',
  charter: '',
  manager: '',
  role: 'staff',
  authorizedDriver: false,
  active: true,
};
export function Admin({
  trips,
  onOpenTrip,
  settings,
  onSettings,
  onChanged,
}: {
  trips: Trip[];
  onOpenTrip: (id: string) => void;
  settings: Settings;
  onSettings: (s: Settings) => void;
  onChanged: () => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null),
    [tab, setTab] = useState('vehicles'),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [vehicle, setVehicle] = useState<VehicleDraft | null>(null),
    [staff, setStaff] = useState<UserDraft | null>(null),
    [reason, setReason] = useState(''),
    [replacement, setReplacement] = useState(false),
    [invitation, setInvitation] = useState('');
  const [approvedEmail, setApprovedEmail] = useState('');
  const [bookingManagers, setBookingManagers] = useState(
    (settings.reservationManagerEmails || []).join('\n'),
  );
  const [reviewers, setReviewers] = useState((settings.returnReviewerEmails || []).join('\n'));
  const [config, setConfig] = useState(settings),
    [recipients, setRecipients] = useState<string[]>(
      settings.notificationRecipients.length ? settings.notificationRecipients : [''],
    ),
    [employeeCopy, setEmployeeCopy] = useState(settings.employeeCopy);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const editorTitle = useRef<HTMLHeadingElement>(null);
  const editorId = vehicle
    ? 'vehicle:' + (vehicle.id || 'new')
    : staff
      ? 'staff:' + (staff.id || 'new')
      : null;
  function focusEditor() {
    const heading = editorTitle.current;
    heading?.focus({ preventScroll: true });
    heading?.closest('form')?.scrollIntoView({ block: 'start' });
  }
  useEffect(() => {
    if (editorId) focusEditor();
  }, [editorId]);
  function rememberEditorTrigger(button: HTMLButtonElement) {
    if (editorTrigger.current === button) focusEditor();
    editorTrigger.current = button;
  }
  function closeEditor() {
    setVehicle(null);
    setStaff(null);
    editorTrigger.current?.focus();
    editorTrigger.current = null;
  }
  async function load() {
    setLoadError('');
    try {
      setOverview(await api<Overview>('/admin/overview'));
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await load();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function newVehicle(e: React.MouseEvent<HTMLButtonElement>) {
    rememberEditorTrigger(e.currentTarget);
    setReason('');
    setReplacement(false);
    setVehicle({
      name: '',
      make: '',
      model: '',
      year: new Date().getFullYear(),
      plate: '',
      vinLast4: '',
      site: settings.site,
      currentMileage: 0,
      status: 'available',
      photoUrl: '',
      notes: '',
      archived: false,
    });
  }
  async function saveVehicle(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle) return;
    void perform(async () => {
      const { id, ...body } = vehicle;
      if (id)
        await patch(`/admin/vehicles/${id}`, { ...body, reason, odometerReplacement: replacement });
      else await post('/admin/vehicles', body);
      closeEditor();
      setNotice('Vehicle record saved. Historical trip identities are unchanged.');
    });
  }
  async function saveStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!staff) return;
    void perform(async () => {
      const {
        id,
        staffApproved,
        canAccessFleet: _fleet,
        canReviewReturns: _review,
        ...body
      } = staff;
      if (id) await patch(`/admin/users/${id}`, { ...body, staffApproved, reason });
      else {
        const result = await post<{ inviteToken: string }>('/admin/users', body);
        setInvitation(`${location.origin}/#invite=${result.inviteToken}`);
      }
      closeEditor();
      setNotice('Staff access saved. Share new invitations privately with the intended employee.');
    });
  }
  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    void perform(async () => {
      const result = await patch<{ settings: Settings }>('/admin/settings', {
        ...config,
        reason,
      });
      setConfig(result.settings);
      onSettings(result.settings);
      setReason('');
      setNotice('Organization settings saved.');
    });
  }
  function saveRecipients(e: React.FormEvent) {
    e.preventDefault();
    void perform(async () => {
      const notificationRecipients = [
        ...new Set(recipients.map((email) => email.trim().toLowerCase()).filter(Boolean)),
      ];
      const result = await patch<{ settings: Settings }>('/admin/settings', {
        notificationRecipients,
        employeeCopy,
        reason: 'Administrator updated completed-form email recipients',
      });
      setRecipients(notificationRecipients.length ? notificationRecipients : ['']);
      setConfig((current) => ({ ...current, notificationRecipients, employeeCopy }));
      onSettings(result.settings);
      setNotice(
        'Form email recipients saved. Future checkout and check-in reports will use this list.',
      );
    });
  }
  const formEmails = useMemo(() => {
    const notices = overview?.notifications ?? [];
    const tripsById = new Map(trips.map((trip) => [trip.id, trip]));
    const checkIns = new Map(notices.filter((n) => n.stage === 'return').map((n) => [n.tripId, n]));
    return notices.map((notice) => {
      const trip = tripsById.get(notice.tripId);
      const checkIn = checkIns.get(notice.tripId);
      const superseded = notice.stage === 'checkout' && Boolean(trip?.returnedAt || checkIn);
      return { notice, trip, checkIn, superseded };
    });
  }, [overview, trips]);
  const used = overview?.storage.bytes || 0,
    limit = overview?.storage.limitBytes || 1;
  return (
    <section className="page-enter">
      <div className="page-heading">
        <div>
          <p className="eyebrow">FLEET ADMINISTRATION</p>
          <h1>Keep things running.</h1>
          <p>Manage access, vehicle records and inspection policies.</p>
        </div>
        <ShieldCheck size={32} strokeWidth={1.4} />
      </div>
      <div className="admin-tabs" role="tablist" aria-label="Administration">
        {adminTabs.map((value, index) => (
          <button
            key={value}
            role="tab"
            id={'admin-tab-' + value}
            tabIndex={tab === value ? 0 : -1}
            aria-controls="admin-panel"
            onKeyDown={(e) => {
              const targets: Record<string, number> = {
                ArrowLeft: (index + adminTabs.length - 1) % adminTabs.length,
                ArrowRight: (index + 1) % adminTabs.length,
                Home: 0,
                End: adminTabs.length - 1,
              };
              if (!(e.key in targets)) return;
              e.preventDefault();
              const next = document.getElementById('admin-tab-' + adminTabs[targets[e.key]]);
              next?.focus();
              next?.click();
            }}
            aria-selected={tab === value}
            className={tab === value ? 'selected' : ''}
            onClick={() => {
              setTab(value);
              setVehicle(null);
              setStaff(null);
              setError('');
              setReason('');
            }}
          >
            {value === 'notifications' ? 'Form emails' : humanize(value)}
          </button>
        ))}
      </div>
      {loadError && (
        <div className="notice error" role="alert">
          <div>
            <p>{loadError}</p>
            <button type="button" className="button secondary" onClick={() => void load()}>
              Retry loading administration
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice success" role="status">
          {notice}
        </div>
      )}
      {invitation && (
        <div className="notice warning invitation">
          <div>
            <strong>Private, one-use invitation — expires in 72 hours</strong>
            <p>
              This grants account access. Share it only with the intended employee through your
              approved channel.
            </p>
            <input
              aria-label="Private invitation link"
              readOnly
              value={invitation}
              onFocus={(e) => e.target.select()}
            />
            <button className="text-button" onClick={() => setInvitation('')}>
              Hide invitation
            </button>
          </div>
        </div>
      )}
      {!overview ? (
        <div role="tabpanel" id="admin-panel" aria-labelledby={'admin-tab-' + tab}>
          {!loadError && <p role="status">Loading administration…</p>}
        </div>
      ) : (
        <div role="tabpanel" id="admin-panel" aria-labelledby={'admin-tab-' + tab}>
          {tab === 'vehicles' && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Vehicle directory</h2>
                  <p>Archive vehicles to preserve their inspection history.</p>
                </div>
                <button className="button primary" onClick={newVehicle}>
                  <Plus size={18} /> Add vehicle
                </button>
              </div>
              {overview.vehicles.map((v) => (
                <div className="admin-row" key={v.id}>
                  <div>
                    <strong>
                      {v.name}
                      {v.archived ? ' · Archived' : ''}
                    </strong>
                    <p>
                      {v.year} {v.make} {v.model} · {v.plate} · {v.site}
                    </p>
                  </div>
                  <span>{miles(v.currentMileage)} mi</span>
                  <Status value={v.status} />
                  <button
                    className="button secondary compact"
                    onClick={(e) => {
                      rememberEditorTrigger(e.currentTarget);
                      const { id, ...rest } = v;
                      setVehicle({ ...rest, id });
                      setReason('');
                      setReplacement(false);
                    }}
                  >
                    Edit vehicle
                  </button>
                </div>
              ))}
              {!overview.vehicles.length && (
                <p className="empty-inline">
                  Add the first vehicle to make it available to authorized drivers.
                </p>
              )}
              {vehicle && (
                <form className="editor-panel" onSubmit={saveVehicle}>
                  <div className="section-heading">
                    <h2 ref={editorTitle} tabIndex={-1}>
                      {vehicle.id ? 'Edit vehicle' : 'Add vehicle'}
                    </h2>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Close vehicle editor"
                      onClick={closeEditor}
                    >
                      <X />
                    </button>
                  </div>
                  <div className="form-grid">
                    {(
                      [
                        ['name', 'Display name'],
                        ['make', 'Make'],
                        ['model', 'Model'],
                        ['plate', 'License plate / asset ID'],
                        ['vinLast4', 'VIN last four'],
                        ['site', 'Site / location'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <input
                          required
                          maxLength={key === 'vinLast4' ? 4 : 200}
                          value={vehicle[key]}
                          onChange={(e) => setVehicle({ ...vehicle, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                    <label>
                      Year
                      <input
                        type="number"
                        required
                        min={1900}
                        max={2200}
                        value={vehicle.year}
                        onChange={(e) => setVehicle({ ...vehicle, year: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      {vehicle.id ? 'Current mileage (correction)' : 'Initial accepted mileage'}
                      <input
                        type="number"
                        inputMode="numeric"
                        required
                        min={0}
                        step={1}
                        value={vehicle.currentMileage}
                        onChange={(e) =>
                          setVehicle({ ...vehicle, currentMileage: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label>
                      Availability
                      <select
                        value={vehicle.status}
                        onChange={(e) =>
                          setVehicle({ ...vehicle, status: e.target.value as Vehicle['status'] })
                        }
                      >
                        {[
                          'available',
                          'pending_review',
                          'out_of_service',
                          ...(vehicle.status === 'checked_out' ? ['checked_out'] : []),
                        ].map((s) => (
                          <option key={s} value={s}>
                            {humanize(s)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Vehicle photograph URL
                      <input
                        type="text"
                        placeholder="HTTPS URL or upload below after saving"
                        value={vehicle.photoUrl}
                        onChange={(e) => setVehicle({ ...vehicle, photoUrl: e.target.value })}
                      />
                    </label>
                  </div>
                  {vehicle.id && (
                    <label className="button secondary file-button">
                      <Upload size={17} /> Upload vehicle photograph
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={busy}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file)
                            void perform(async () => {
                              const form = new FormData();
                              form.append('file', file);
                              form.append('vehicleId', vehicle.id!);
                              form.append(
                                'reason',
                                reason || 'Vehicle identification photograph updated',
                              );
                              form.append('stage', 'vehicle');
                              form.append('view', 'other');
                              form.append('source', 'upload');
                              form.append('draftId', crypto.randomUUID());
                              const photo = await uploadPhoto(form, () => {});
                              setVehicle({ ...vehicle, photoUrl: photo.url });
                              setNotice('Vehicle photograph stored privately.');
                            });
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                  <label>
                    Vehicle notes
                    <textarea
                      value={vehicle.notes}
                      onChange={(e) => setVehicle({ ...vehicle, notes: e.target.value })}
                    />
                  </label>
                  {vehicle.id && (
                    <>
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={vehicle.archived}
                          onChange={(e) => setVehicle({ ...vehicle, archived: e.target.checked })}
                        />
                        Archive vehicle (retains history)
                      </label>
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={replacement}
                          onChange={(e) => setReplacement(e.target.checked)}
                        />
                        This correction documents an odometer replacement
                      </label>
                      {overview.inspectionReferralVehicleIds?.includes(vehicle.id) && (
                        <button
                          className="button secondary"
                          type="button"
                          disabled={busy || reason.trim().length < 5}
                          onClick={() =>
                            void perform(async () => {
                              await post(`/admin/vehicles/${vehicle.id}/physical-inspection`, {
                                reason,
                              });
                              closeEditor();
                              setNotice(
                                'Physical inspection requested. The vehicle remains on hold for a reviewer.',
                              );
                            })
                          }
                        >
                          Request a physical inspection
                        </button>
                      )}
                      <label>
                        Reason for changes
                        <textarea
                          required
                          minLength={5}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      </label>
                      <p className="fine">
                        Use a trip’s documented correction for changes to signed readings.
                        Master-record changes do not revise historical forms.
                      </p>
                    </>
                  )}
                  <button className="button primary" disabled={busy}>
                    <Save size={17} /> Save vehicle
                  </button>
                </form>
              )}
            </>
          )}
          {tab === 'reviewers' && (
            <>
              <form
                className="form-card"
                onSubmit={(e) => {
                  e.preventDefault();
                  void perform(async () => {
                    const returnReviewerEmails = [
                      ...new Set(
                        reviewers
                          .split(/[\n,;]/)
                          .map((email) => email.trim().toLowerCase())
                          .filter(Boolean),
                      ),
                    ];
                    const result = await patch<{ settings: Settings }>('/admin/settings', {
                      returnReviewerEmails,
                      reason: 'Administrator updated assigned return reviewers',
                    });
                    setReviewers((result.settings.returnReviewerEmails || []).join('\n'));
                    setConfig(result.settings);
                    onSettings(result.settings);
                    setNotice(
                      'Return reviewers saved. New returns require their signed approval before the vehicle is available.',
                    );
                  });
                }}
              >
                <h2>Return reviewers</h2>
                <p>
                  Assign the people who inspect and approve vehicle returns. They sign in with an
                  email code and receive a review request when a vehicle is checked in.
                </p>
                <label>
                  Reviewer email addresses
                  <textarea
                    rows={5}
                    value={reviewers}
                    onChange={(e) => setReviewers(e.target.value)}
                    placeholder="reviewer@school.org"
                  />
                </label>
                <p className="fine">
                  One email per line, up to 20. Reviewers can view returned-trip records and approve
                  or hold vehicles, without full administrator access. They cannot approve their own
                  returns. Assign at least two if reviewers also drive.
                </p>
                <p className="fine">
                  With reviewers assigned, every new return waits for approval. Removing everyone
                  restores administrator review under the existing inspection policy. Form-copy
                  recipients are managed separately under Form emails.
                </p>
                <button className="button primary" disabled={busy}>
                  Save return reviewers
                </button>
              </form>
              <form
                className="form-card"
                onSubmit={(e) => {
                  e.preventDefault();
                  void perform(async () => {
                    const result = await patch<{ settings: Settings }>('/admin/settings', {
                      reservationManagerEmails: bookingManagers
                        .split(/[\n,;]/)
                        .map((v) => v.trim().toLowerCase())
                        .filter(Boolean),
                      reason: 'Administrator updated assigned reservation managers',
                    });
                    setBookingManagers((result.settings.reservationManagerEmails || []).join('\n'));
                    setConfig(result.settings);
                    onSettings(result.settings);
                    setNotice('Reservation managers saved.');
                  });
                }}
              >
                <h2>Reservation managers</h2>
                <label>
                  Reservation manager emails
                  <textarea
                    rows={3}
                    value={bookingManagers}
                    onChange={(e) => setBookingManagers(e.target.value)}
                  />
                </label>
                <p className="fine">
                  Assign approved staff to manage bookings and receive cancellation emails for this
                  fleet. If empty, assigned return reviewers receive them.
                </p>
                <button className="button primary" disabled={busy}>
                  Save reservation managers
                </button>
              </form>
            </>
          )}
          {tab === 'staff' && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Authorized staff</h2>
                  <p>Each person uses an individual account and signature.</p>
                </div>
                <button
                  className="button primary"
                  onClick={(e) => {
                    rememberEditorTrigger(e.currentTarget);
                    setStaff({ ...emptyUser });
                    setReason('');
                    setInvitation('');
                  }}
                >
                  <Plus size={17} /> Invite staff
                </button>
              </div>
              <form
                className="editor-panel"
                onSubmit={(e) => {
                  e.preventDefault();
                  void perform(async () => {
                    await post('/admin/staff-approvals', { email: approvedEmail.trim() });
                    setNotice(
                      `Staff access approved for ${approvedEmail.trim()}. They can now sign in with an email code.`,
                    );
                    setApprovedEmail('');
                  });
                }}
              >
                <label>
                  Staff email to approve
                  <input
                    type="email"
                    required
                    maxLength={254}
                    value={approvedEmail}
                    onChange={(e) => setApprovedEmail(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <p className="fine">
                  Approval opens the fleet workspace. To authorize driving or deactivate an account,
                  choose Edit access.
                </p>
                <button className="button primary" disabled={busy || !approvedEmail.trim()}>
                  Approve email
                </button>
              </form>
              {overview.users.map((u) => (
                <div className="admin-row" key={u.id}>
                  <div>
                    <strong>
                      {u.name || 'Profile not yet completed'}
                      {!u.active ? ' · Inactive' : ''}
                    </strong>
                    <p>
                      {u.email} ·{' '}
                      {u.staffApproved || u.role === 'admin'
                        ? 'Approved staff'
                        : settings.returnReviewerEmails?.includes(u.email)
                          ? 'Assigned reviewer'
                          : 'Awaiting approval'}
                    </p>
                  </div>
                  <span>{humanize(u.role)}</span>
                  <span className="eligibility">
                    {u.authorizedDriver ? 'Authorized driver' : 'No driver access'}
                  </span>
                  <button
                    className="button secondary compact"
                    onClick={(e) => {
                      rememberEditorTrigger(e.currentTarget);
                      setStaff(u);
                      setReason('');
                      setInvitation('');
                    }}
                  >
                    Edit access
                  </button>
                </div>
              ))}
              {staff && (
                <form className="editor-panel" onSubmit={saveStaff}>
                  <div className="section-heading">
                    <h2 ref={editorTitle} tabIndex={-1}>
                      {staff.id ? 'Staff access' : 'Invite a staff member'}
                    </h2>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Close staff editor"
                      onClick={closeEditor}
                    >
                      <X />
                    </button>
                  </div>
                  <div className="form-grid">
                    {(
                      [
                        ['name', 'Full name'],
                        ['email', 'Work email'],
                        ['department', 'Department'],
                        ['charter', 'Charter / school'],
                        ['manager', 'Manager'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <input
                          type={key === 'email' ? 'email' : 'text'}
                          required={(!staff.id && key === 'name') || key === 'email'}
                          value={staff[key]}
                          onChange={(e) => setStaff({ ...staff, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                    <label>
                      Role
                      <select
                        value={staff.role}
                        onChange={(e) =>
                          setStaff({
                            ...staff,
                            role: e.target.value as User['role'],
                            staffApproved: e.target.value === 'admin' || staff.staffApproved,
                          })
                        }
                      >
                        <option value="staff">Staff</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </label>
                  </div>
                  {staff.id && (
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={!!staff.staffApproved}
                        disabled={staff.role === 'admin'}
                        onChange={(e) =>
                          setStaff({
                            ...staff,
                            staffApproved: e.target.checked,
                            authorizedDriver: e.target.checked && staff.authorizedDriver,
                          })
                        }
                      />
                      Approved staff email
                    </label>
                  )}
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={staff.authorizedDriver}
                      onChange={(e) =>
                        setStaff({
                          ...staff,
                          authorizedDriver: e.target.checked,
                          staffApproved: e.target.checked || staff.staffApproved,
                        })
                      }
                    />
                    Authorized float-pool driver
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={staff.active}
                      onChange={(e) => setStaff({ ...staff, active: e.target.checked })}
                    />
                    Account active
                  </label>
                  {staff.id && (
                    <label>
                      Reason for access change
                      <textarea
                        minLength={5}
                        required
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                  )}
                  <div className="row">
                    <button disabled={busy} className="button primary">
                      {staff.id ? 'Save access' : 'Create private invitation'}
                    </button>
                    {staff.id && (
                      <button
                        type="button"
                        disabled={busy || reason.length < 5}
                        className="button secondary"
                        onClick={() =>
                          void perform(async () => {
                            const r = await post<{ inviteToken: string }>(
                              `/admin/users/${staff.id}/invite`,
                              { reason },
                            );
                            setInvitation(`${location.origin}/#invite=${r.inviteToken}`);
                            setNotice(
                              'New one-use invitation created. Active sessions for this account were revoked.',
                            );
                          })
                        }
                      >
                        Reset / renew invitation
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          )}
          {tab === 'settings' && (
            <form onSubmit={saveSettings}>
              <div className="section-heading">
                <div>
                  <h2>Organization & policies</h2>
                  <p>Changes apply to future inspections. Signed snapshots remain intact.</p>
                </div>
              </div>
              <div className="form-grid">
                {(
                  [
                    ['appName', 'Application name'],
                    ['organizationName', 'Organization'],
                    ['site', 'Default site'],
                    ['timezone', 'Site timezone'],
                    ['logoUrl', 'Approved logo URL'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      required={key !== 'logoUrl'}
                      value={config[key]}
                      onChange={(e) => setConfig({ ...config, [key]: e.target.value })}
                    />
                  </label>
                ))}
                <label>
                  Brand accent
                  <input
                    type="color"
                    value={config.accentColor}
                    onChange={(e) => setConfig({ ...config, accentColor: e.target.value })}
                  />
                </label>
                <label>
                  Representative workflow
                  <select
                    value={config.reviewMode}
                    onChange={(e) =>
                      setConfig({ ...config, reviewMode: e.target.value as Settings['reviewMode'] })
                    }
                  >
                    <option value="self_service">Self-service employee inspection</option>
                    <option value="representative">Authenticated representative review</option>
                  </select>
                </label>
                <label>
                  Flag trip increases above (miles)
                  <input
                    type="number"
                    required
                    min={1}
                    value={config.largeMileageThreshold}
                    onChange={(e) =>
                      setConfig({ ...config, largeMileageThreshold: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  Standard session inactivity limit (minutes)
                  <input
                    type="number"
                    required
                    min={5}
                    max={120}
                    value={config.sessionMinutes}
                    onChange={(e) =>
                      setConfig({ ...config, sessionMinutes: Number(e.target.value) })
                    }
                  />
                </label>
                <label>
                  Photo storage budget (GiB)
                  <input
                    type="number"
                    required
                    min={0.01}
                    step={0.01}
                    value={Math.round((config.storageLimitBytes / 1024 ** 3) * 100) / 100}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        storageLimitBytes: Math.round(Number(e.target.value) * 1024 ** 3),
                      })
                    }
                  />
                </label>
                <label>
                  Closed trip retention (days)
                  <input type="number" required readOnly value={60} />
                </label>
              </div>
              <div className="notice neutral">
                Closed trip forms, photos and receipts are removed after 60 days, including
                recoverable backup copies. Daily cleanup may take up to 24 hours after expiry.
                Account deletion removes associated data earlier. Active trips remain until closed
                or an account deletion request is processed.
              </div>
              <h3>Photograph requirements</h3>
              <p>
                Front, rear, driver side and passenger side are always required at checkout and
                return.
              </p>
              <div className="check-grid">
                {['windshield', 'interior', 'odometer', 'receipt', 'wheels'].map((view) => (
                  <label className="check-label" key={view}>
                    <input
                      type="checkbox"
                      checked={config.requiredPhotoViews?.includes(view) || false}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          requiredPhotoViews: e.target.checked
                            ? [...(config.requiredPhotoViews || []), view]
                            : (config.requiredPhotoViews || []).filter((v) => v !== view),
                        })
                      }
                    />
                    Require {view}
                  </label>
                ))}
              </div>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={config.allowPhotoImports}
                  onChange={(e) => setConfig({ ...config, allowPhotoImports: e.target.checked })}
                />
                Allow labeled imported photographs in addition to camera captures
              </label>
              <p className="fine">
                Manage assistant recipients and employee copies in the{' '}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    const emailsTab = document.getElementById('admin-tab-notifications');
                    emailsTab?.focus();
                    emailsTab?.click();
                  }}
                >
                  Form emails tab
                </button>
                .
              </p>
              <label>
                Reason for configuration changes
                <textarea
                  required
                  minLength={5}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button className="button primary" disabled={busy}>
                <Save size={17} /> Save organization settings
              </button>
            </form>
          )}
          {tab === 'notifications' && (
            <>
              <form className="form-email-settings" onSubmit={saveRecipients}>
                <div className="form-email-heading">
                  <h2>Form email recipients</h2>
                  <p>
                    Add your admin assistants and anyone responsible for keeping vehicle records.
                  </p>
                </div>
                <div className="form-email-schedule">
                  <div>
                    <strong>At checkout</strong>
                    <p>
                      Completed checkout front, check-in back marked “Not yet returned,” and
                      checkout photos.
                    </p>
                  </div>
                  <div>
                    <strong>At check-in</strong>
                    <p>
                      Both completed forms, signatures, damage marks, and all checkout and return
                      photos.
                    </p>
                  </div>
                </div>
                <fieldset disabled={busy}>
                  <legend>Assistant email addresses</legend>
                  <p className="fine">
                    Up to 20 recipients. They receive the PDF by email and do not need an app
                    account.
                  </p>
                  {recipients.map((email, index) => (
                    <div className="form-recipient-row" key={index}>
                      <label>
                        Email address {index + 1}
                        <input
                          type="email"
                          value={email}
                          placeholder="assistant@yourorganization.org"
                          maxLength={254}
                          onChange={(e) =>
                            setRecipients((current) =>
                              current.map((value, i) => (i === index ? e.target.value : value)),
                            )
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove recipient ${index + 1}`}
                        onClick={() =>
                          setRecipients((current) =>
                            current.length === 1 ? [''] : current.filter((_, i) => i !== index),
                          )
                        }
                      >
                        <X size={18} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="button secondary"
                    disabled={recipients.length >= 20}
                    onClick={() => setRecipients((current) => [...current, ''])}
                  >
                    <Plus size={17} /> Add recipient
                  </button>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={employeeCopy}
                      onChange={(e) => setEmployeeCopy(e.target.checked)}
                    />
                    Also email a copy to the employee who checked out the vehicle
                  </label>
                </fieldset>
                <p className="fine">
                  Reports send automatically after submission, or after the required representative
                  signature. Changes apply to future reports; earlier failed reports can be retried
                  below.
                </p>
                <button className="button primary" disabled={busy}>
                  <Save size={17} /> Save email recipients
                </button>
              </form>
              <h2>Sending history</h2>
              <p>
                Accepted means the sending provider took the message. Delivered means the
                recipient’s mail server accepted it. Check the provider’s records before retrying a
                delayed or unknown send.
              </p>
              {formEmails.map(({ notice: n, trip, checkIn, superseded }) => (
                <div
                  className="notification-admin"
                  key={n.id}
                  role="group"
                  aria-labelledby={'form-notice-' + n.id}
                >
                  <div className="row between">
                    <strong id={'form-notice-' + n.id} tabIndex={-1}>
                      {n.stage === 'return'
                        ? 'Checkout + check-in'
                        : n.stage === 'return_review'
                          ? 'Return review request'
                          : 'Checkout'}{' '}
                      · {n.tripId.slice(0, 8)}
                    </strong>
                    <Status value={n.status} />
                  </div>
                  {trip && (
                    <p>
                      {trip.vehicleSnapshot.name} · {trip.employeeSnapshot.name}
                    </p>
                  )}
                  <p>
                    {!n.deliveries?.length &&
                      `${n.recipients?.join(', ') || 'No recipients configured'} · `}
                    {n.attempts} {n.attempts === 1 ? 'attempt' : 'attempts'}
                  </p>
                  {n.deliveries?.map((delivery) => (
                    <div className="row between" key={delivery.email}>
                      <p>
                        {delivery.email} ·{' '}
                        {delivery.status === 'delivered'
                          ? 'Delivered to mail server'
                          : humanize(delivery.status)}
                        {delivery.viaLink ? ' · Private download link' : ''} ·{' '}
                        {formatDate(delivery.updatedAt, settings.timezone)}
                      </p>
                      {!superseded &&
                        ['failed', 'bounced', 'suppressed', 'unknown', 'delayed'].includes(
                          delivery.status,
                        ) &&
                        !['pending', 'processing', 'awaiting_review'].includes(n.status) && (
                          <button
                            className="button secondary"
                            disabled={busy}
                            onClick={() => {
                              const uncertain = ['unknown', 'delayed'].includes(delivery.status);
                              const reason = uncertain
                                ? window.prompt(
                                    'Check provider records and enter a reason to resend to this recipient.',
                                  )
                                : undefined;
                              if (uncertain && (!reason || reason.length < 5)) return;
                              void perform(async () => {
                                await post(`/admin/notifications/${n.id}/retry`, {
                                  recipient: delivery.email,
                                  resend: uncertain,
                                  reason,
                                });
                                setNotice(`Retry requested for ${delivery.email}.`);
                              });
                            }}
                          >
                            Retry this recipient
                          </button>
                        )}
                    </div>
                  ))}
                  {n.error && <p className="inline-error">{n.error}</p>}
                  <p className="fine">
                    {formatDate(n.createdAt, settings.timezone)}
                    {n.acceptedAt
                      ? ` · Accepted ${formatDate(n.acceptedAt, settings.timezone)}`
                      : ''}
                  </p>
                  {superseded && (
                    <>
                      <p>This checkout email predates the vehicle’s return.</p>
                      {checkIn ? (
                        <button
                          className="button secondary"
                          onClick={() =>
                            document.getElementById('form-notice-' + checkIn.id)?.focus()
                          }
                        >
                          View check-in email
                        </button>
                      ) : (
                        <button className="button secondary" onClick={() => onOpenTrip(n.tripId)}>
                          Open completed trip forms
                        </button>
                      )}
                    </>
                  )}
                  {!superseded &&
                    !['processing', 'pending', 'awaiting_review'].includes(n.status) && (
                      <button
                        className="button secondary"
                        disabled={busy}
                        onClick={() => {
                          const resend =
                            !['failed', 'skipped'].includes(n.status) ||
                            n.requiresResendConfirmation;
                          let reason = '';
                          if (resend) {
                            reason =
                              window.prompt(
                                'Check provider records before resending. Explain why another copy is needed:',
                              ) || '';
                            if (reason.length < 5) return;
                          }
                          void perform(async () => {
                            await post(
                              `/admin/notifications/${n.id}/retry`,
                              resend ? { resend: true, reason } : {},
                            );
                            setNotice('Notification processed. Check its current status below.');
                          });
                        }}
                      >
                        {['failed', 'skipped'].includes(n.status)
                          ? 'Retry notification'
                          : 'Explicitly resend report'}
                      </button>
                    )}
                </div>
              ))}
              {!formEmails.length && (
                <p className="empty-inline">
                  No notifications yet. Each submitted checkout and return creates one report
                  notification.
                </p>
              )}
            </>
          )}
          {tab === 'audit' && (
            <>
              <h2>Administrative audit</h2>
              <p>Latest 500 changes. Complete audit history is retained in the database backup.</p>
              {overview.audit.map((a) => (
                <details className="audit-row" key={a.id}>
                  <summary>
                    <strong>{humanize(a.action)}</strong>
                    <span>
                      {a.actorName} · {formatDate(a.createdAt, settings.timezone)}
                    </span>
                  </summary>
                  <p>{a.reason}</p>
                  <div className="audit-values">
                    <div>
                      <strong>Before</strong>
                      <pre>{JSON.stringify(a.before, null, 2)}</pre>
                    </div>
                    <div>
                      <strong>After</strong>
                      <pre>{JSON.stringify(a.after, null, 2)}</pre>
                    </div>
                  </div>
                </details>
              ))}
              {!overview.audit.length && (
                <p className="empty-inline">Administrative changes will appear here.</p>
              )}
            </>
          )}
          <div className="storage-panel">
            <div className="row between">
              <strong>Private storage</strong>
              <span>
                {(used / 1024 ** 3).toFixed(2)} / {(limit / 1024 ** 3).toFixed(1)} GiB
              </span>
            </div>
            <progress max={limit} value={Math.min(used, limit)} />
            <p>
              Database, originals, viewing copies and reports. Photo uploads stop at the configured
              budget; existing evidence is retained. Backups require separate capacity.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
