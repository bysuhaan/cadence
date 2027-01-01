import { sql } from 'drizzle-orm';
import type pg from 'pg';

/**
 * Ensures all schema tables and partial indexes exist without needing external drizzle-kit CLI at runtime.
 * Safe and idempotent on startup and in integration tests.
 */
export async function ensureSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS "pgcrypto";

    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email VARCHAR(255) NOT NULL UNIQUE,
      name VARCHAR(80) NOT NULL,
      password_hash TEXT NOT NULL,
      timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
      availability_status VARCHAR(32) NOT NULL DEFAULT 'available',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS workspace_invites (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code_hash VARCHAR(128) NOT NULL UNIQUE,
      email VARCHAR(255),
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      used_by UUID REFERENCES users(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pairing_codes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code VARCHAR(16) NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS companion_devices (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_type VARCHAR(24) NOT NULL,
      device_name VARCHAR(100) NOT NULL,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      last_seen_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS stored_files (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      uploader_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      storage_key VARCHAR(255) NOT NULL UNIQUE,
      original_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(128) NOT NULL,
      size_bytes INTEGER NOT NULL,
      purpose VARCHAR(24) NOT NULL,
      expires_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(200) NOT NULL,
      description TEXT,
      creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assignee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(32) NOT NULL DEFAULT 'backlog',
      is_priority BOOLEAN NOT NULL DEFAULT FALSE,
      priority_set_at TIMESTAMPTZ,
      committed_date VARCHAR(10),
      due_at TIMESTAMPTZ NOT NULL,
      expected_minutes INTEGER NOT NULL,
      actual_seconds INTEGER NOT NULL DEFAULT 0,
      focused_seconds INTEGER NOT NULL DEFAULT 0,
      distracted_seconds INTEGER NOT NULL DEFAULT 0,
      idle_seconds INTEGER NOT NULL DEFAULT 0,
      slip_count INTEGER NOT NULL DEFAULT 0,
      require_proof BOOLEAN NOT NULL DEFAULT FALSE,
      require_peer_signoff BOOLEAN NOT NULL DEFAULT FALSE,
      needs_continue_progress BOOLEAN NOT NULL DEFAULT FALSE,
      proof_note TEXT,
      proof_url TEXT,
      proof_file_id UUID REFERENCES stored_files(id) ON DELETE SET NULL,
      signed_off_by UUID REFERENCES users(id) ON DELETE SET NULL,
      signed_off_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status ON tasks(assignee_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due_at ON tasks(due_at);

    CREATE TABLE IF NOT EXISTS task_reschedules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      old_due_at TIMESTAMPTZ NOT NULL,
      new_due_at TIMESTAMPTZ NOT NULL,
      reason TEXT NOT NULL,
      slip_number INTEGER NOT NULL,
      approval_status VARCHAR(24) NOT NULL,
      reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      review_comment TEXT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS task_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ,
      last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_active_input_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      end_reason VARCHAR(32),
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      focused_seconds INTEGER NOT NULL DEFAULT 0,
      neutral_seconds INTEGER NOT NULL DEFAULT 0,
      distracted_seconds INTEGER NOT NULL DEFAULT 0,
      idle_seconds INTEGER NOT NULL DEFAULT 0,
      unverified_seconds INTEGER NOT NULL DEFAULT 0,
      focus_score INTEGER,
      live_app_name VARCHAR(120),
      live_domain VARCHAR(255),
      live_verdict VARCHAR(24),
      live_is_background_audio BOOLEAN NOT NULL DEFAULT FALSE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_session_per_user ON task_sessions(user_id) WHERE is_active = TRUE;
    CREATE INDEX IF NOT EXISTS idx_sessions_task ON task_sessions(task_id);

    CREATE TABLE IF NOT EXISTS activity_buckets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id UUID NOT NULL REFERENCES task_sessions(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL,
      ended_at TIMESTAMPTZ NOT NULL,
      duration_sec INTEGER NOT NULL,
      app_name VARCHAR(120) NOT NULL,
      domain VARCHAR(255),
      is_idle BOOLEAN NOT NULL DEFAULT FALSE,
      is_background_audio BOOLEAN NOT NULL DEFAULT FALSE,
      category VARCHAR(24) NOT NULL,
      anomaly_flag VARCHAR(32) NOT NULL DEFAULT 'none',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_activity_session ON activity_buckets(session_id, started_at);

    CREATE TABLE IF NOT EXISTS focus_rules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      pattern VARCHAR(200) NOT NULL,
      match_type VARCHAR(16) NOT NULL,
      category VARCHAR(24) NOT NULL,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS task_work_overrides (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      domain_or_url VARCHAR(500) NOT NULL,
      reason VARCHAR(300) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS reports (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id UUID REFERENCES users(id) ON DELETE SET NULL,
      title VARCHAR(200) NOT NULL,
      summary_note TEXT,
      external_url TEXT,
      file_id UUID REFERENCES stored_files(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      expired_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_reports_expires ON reports(expires_at);

    CREATE TABLE IF NOT EXISTS nudges (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type VARCHAR(48) NOT NULL,
      title VARCHAR(200) NOT NULL,
      body TEXT NOT NULL,
      task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
      report_id UUID REFERENCES reports(id) ON DELETE CASCADE,
      reschedule_id UUID REFERENCES task_reschedules(id) ON DELETE CASCADE,
      actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      action_required BOOLEAN NOT NULL DEFAULT FALSE,
      read_at TIMESTAMPTZ,
      resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

    CREATE TABLE IF NOT EXISTS notification_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      dedupe_key VARCHAR(255) NOT NULL UNIQUE,
      channel VARCHAR(24) NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS weekly_snapshots (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      week_start VARCHAR(10) NOT NULL UNIQUE,
      week_end VARCHAR(10) NOT NULL,
      winner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      payload_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Phase 2+ Expansion Columns (idempotent)
    ALTER TABLE users ADD COLUMN IF NOT EXISTS landscape_theme VARCHAR(32) NOT NULL DEFAULT 'sage_hills';
    ALTER TABLE pairing_codes ADD COLUMN IF NOT EXISTS device_type VARCHAR(24);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS landscape_mode VARCHAR(16) NOT NULL DEFAULT 'dynamic';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS landscape_day_night_auto BOOLEAN NOT NULL DEFAULT TRUE;

    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS category VARCHAR(32) NOT NULL DEFAULT 'general';
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS original_due_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS original_expected_minutes INTEGER NOT NULL DEFAULT 30;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS blocked_seconds INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

    ALTER TABLE nudges ADD COLUMN IF NOT EXISTS template_key VARCHAR(64);
    ALTER TABLE nudges ADD COLUMN IF NOT EXISTS reply_text TEXT;
    ALTER TABLE nudges ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ;
    ALTER TABLE nudges ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
    ALTER TABLE nudges ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;

    CREATE TABLE IF NOT EXISTS user_capacities (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      work_start_hour INTEGER NOT NULL DEFAULT 9,
      work_start_minute INTEGER NOT NULL DEFAULT 0,
      work_end_hour INTEGER NOT NULL DEFAULT 18,
      work_end_minute INTEGER NOT NULL DEFAULT 0,
      break_minutes INTEGER NOT NULL DEFAULT 60,
      working_days JSONB NOT NULL DEFAULT '[1,2,3,4,5]'::jsonb,
      quiet_hours_start VARCHAR(5),
      quiet_hours_end VARCHAR(5),
      daily_review_time VARCHAR(5) NOT NULL DEFAULT '20:00',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS capacity_adjustments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date VARCHAR(10) NOT NULL,
      kind VARCHAR(24) NOT NULL,
      available_minutes INTEGER,
      note VARCHAR(300),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_capacity_adj_user_date ON capacity_adjustments(user_id, date);

    CREATE TABLE IF NOT EXISTS capacity_decisions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date VARCHAR(10) NOT NULL,
      committed_minutes INTEGER NOT NULL,
      adjusted_minutes INTEGER NOT NULL,
      available_minutes INTEGER NOT NULL,
      accepted_risk BOOLEAN NOT NULL DEFAULT FALSE,
      note VARCHAR(300),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS task_blockers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      declared_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      responsible_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      category VARCHAR(32) NOT NULL,
      reason TEXT NOT NULL,
      required_action TEXT NOT NULL,
      expected_resolution_at TIMESTAMPTZ,
      evidence_url TEXT,
      can_partially_continue BOOLEAN NOT NULL DEFAULT FALSE,
      status VARCHAR(24) NOT NULL DEFAULT 'open',
      acknowledged_at TIMESTAMPTZ,
      resolved_at TIMESTAMPTZ,
      blocked_seconds INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS blocker_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      blocker_id UUID NOT NULL REFERENCES task_blockers(id) ON DELETE CASCADE,
      actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
      event_type VARCHAR(48) NOT NULL,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS task_dependencies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      depends_on_task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_task_dependency ON task_dependencies(task_id, depends_on_task_id);

    CREATE TABLE IF NOT EXISTS shared_focus_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      host_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(120) NOT NULL DEFAULT 'Focus Together',
      duration_minutes INTEGER,
      status VARCHAR(24) NOT NULL DEFAULT 'inviting',
      countdown_started_at TIMESTAMPTZ,
      started_at TIMESTAMPTZ,
      ended_at TIMESTAMPTZ,
      summary_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS shared_focus_participants (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      shared_session_id UUID NOT NULL REFERENCES shared_focus_sessions(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
      invite_status VARCHAR(24) NOT NULL DEFAULT 'invited',
      active_seconds INTEGER NOT NULL DEFAULT 0,
      focused_seconds INTEGER NOT NULL DEFAULT 0,
      joined_at TIMESTAMPTZ,
      left_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_shared_focus_participant ON shared_focus_participants(shared_session_id, user_id);

    CREATE TABLE IF NOT EXISTS daily_receipts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date VARCHAR(10) NOT NULL,
      shared_with_team BOOLEAN NOT NULL DEFAULT FALSE,
      payload_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_receipt_user_date ON daily_receipts(user_id, date);

    CREATE TABLE IF NOT EXISTS team_milestones (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      milestone_key VARCHAR(64) NOT NULL,
      date VARCHAR(10) NOT NULL,
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL,
      achieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_milestone_key_date ON team_milestones(milestone_key, date);

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key VARCHAR(128) PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      response_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE tasks ALTER COLUMN category TYPE VARCHAR(64);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS category_id VARCHAR(64);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS subcategory_id VARCHAR(64);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS subcategory_name VARCHAR(64);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority_level VARCHAR(16) NOT NULL DEFAULT 'normal';
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS proof_type VARCHAR(24) NOT NULL DEFAULT 'any';
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS reminder_minutes_before INTEGER;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_rule VARCHAR(24) NOT NULL DEFAULT 'none';
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS subtasks JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS acceptance_criteria TEXT;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS reference_links JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS related_report_id UUID;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS template_id UUID;

    CREATE TABLE IF NOT EXISTS task_categories (
      id VARCHAR(64) PRIMARY KEY,
      slug VARCHAR(64) NOT NULL,
      name VARCHAR(64) NOT NULL,
      parent_id VARCHAR(64),
      icon VARCHAR(32) NOT NULL DEFAULT 'layers',
      color VARCHAR(24) NOT NULL DEFAULT '#5F7A68',
      sort_order INTEGER NOT NULL DEFAULT 0,
      usage_count INTEGER NOT NULL DEFAULT 0,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      is_archived BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS task_templates (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(80) NOT NULL,
      title_prefix VARCHAR(120),
      description_template TEXT,
      category_id VARCHAR(64) NOT NULL DEFAULT 'general',
      subcategory_id VARCHAR(64),
      expected_minutes INTEGER NOT NULL DEFAULT 30,
      priority_level VARCHAR(16) NOT NULL DEFAULT 'normal',
      require_proof BOOLEAN NOT NULL DEFAULT FALSE,
      proof_type VARCHAR(24) NOT NULL DEFAULT 'any',
      require_peer_signoff BOOLEAN NOT NULL DEFAULT FALSE,
      checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
      usage_count INTEGER NOT NULL DEFAULT 0,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      is_archived BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Tracking Integrity & Coverage Migrations (idempotent)
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS unverified_seconds INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE task_sessions ADD COLUMN IF NOT EXISTS unverified_seconds INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE task_sessions ALTER COLUMN focus_score DROP NOT NULL;
    ALTER TABLE task_sessions ALTER COLUMN focus_score SET DEFAULT NULL;
    UPDATE task_sessions
      SET focus_score = NULL
      WHERE focus_score = 100
        AND (focused_seconds + neutral_seconds + distracted_seconds + idle_seconds) = 0;

    -- Workspace Overhaul: Personal Ordering, Progress Logs, Focus Together v2, Team Updates, Global Pinned Announcements
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_personal_draft BOOLEAN NOT NULL DEFAULT FALSE;

    ALTER TABLE shared_focus_sessions ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE shared_focus_sessions ALTER COLUMN status SET DEFAULT 'waiting';
    UPDATE shared_focus_participants p SET joined_at = NULL
      FROM shared_focus_sessions s WHERE s.id = p.shared_session_id AND s.status = 'inviting';
    UPDATE shared_focus_sessions SET status = 'waiting' WHERE status = 'inviting';
    ALTER TABLE shared_focus_participants ADD COLUMN IF NOT EXISTS suggested_at TIMESTAMPTZ;
    ALTER TABLE notifications ADD COLUMN IF NOT EXISTS focus_session_id UUID REFERENCES shared_focus_sessions(id) ON DELETE CASCADE;
    ALTER TABLE shared_focus_participants ADD COLUMN IF NOT EXISTS choosing_until TIMESTAMPTZ;
    ALTER TABLE shared_focus_participants ADD COLUMN IF NOT EXISTS remind_me_at TIMESTAMPTZ;
    ALTER TABLE shared_focus_participants ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;
    ALTER TABLE shared_focus_sessions ADD COLUMN IF NOT EXISTS is_custom_objective BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE shared_focus_sessions ADD COLUMN IF NOT EXISTS objective TEXT;
    ALTER TABLE shared_focus_sessions ADD COLUMN IF NOT EXISTS message TEXT;
    ALTER TABLE shared_focus_sessions ADD COLUMN IF NOT EXISTS meeting_url TEXT;
    ALTER TABLE shared_focus_sessions ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

    ALTER TABLE shared_focus_participants ADD COLUMN IF NOT EXISTS custom_objective TEXT;
    ALTER TABLE shared_focus_participants ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;

    CREATE TABLE IF NOT EXISTS task_progress_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind VARCHAR(32) NOT NULL DEFAULT 'progress',
      note TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_task_progress_task ON task_progress_logs(task_id, created_at);

    CREATE TABLE IF NOT EXISTS team_updates (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      update_type VARCHAR(24) NOT NULL DEFAULT 'progress',
      body TEXT NOT NULL,
      task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
      mentioned_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      links_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      attachment_file_id UUID REFERENCES stored_files(id) ON DELETE SET NULL,
      is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
      edited_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_team_updates_created ON team_updates(created_at);

    CREATE TABLE IF NOT EXISTS team_update_replies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      update_id UUID NOT NULL REFERENCES team_updates(id) ON DELETE CASCADE,
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_team_update_replies_update ON team_update_replies(update_id, created_at);

    CREATE TABLE IF NOT EXISTS team_update_reactions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      update_id UUID NOT NULL REFERENCES team_updates(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji VARCHAR(16) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_update_reaction ON team_update_reactions(update_id, user_id, emoji);

    CREATE TABLE IF NOT EXISTS team_update_acknowledgements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      update_id UUID NOT NULL REFERENCES team_updates(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_update_ack ON team_update_acknowledgements(update_id, user_id);

    CREATE TABLE IF NOT EXISTS pinned_announcements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(160) NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      link_url TEXT,
      meeting_type VARCHAR(24),
      meeting_at TIMESTAMPTZ,
      task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
      source_update_id UUID REFERENCES team_updates(id) ON DELETE SET NULL,
      expiry_mode VARCHAR(24) NOT NULL DEFAULT 'manual',
      expires_at TIMESTAMPTZ,
      unpinned_at TIMESTAMPTZ,
      unpinned_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_pinned_active ON pinned_announcements(unpinned_at, expires_at);

    CREATE TABLE IF NOT EXISTS pinned_acknowledgements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      pin_id UUID NOT NULL REFERENCES pinned_announcements(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      acknowledged_at TIMESTAMPTZ,
      dismissed_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_pin_ack_user ON pinned_acknowledgements(pin_id, user_id);

    ALTER TABLE companion_devices ADD COLUMN IF NOT EXISTS companion_version VARCHAR(32);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS landscape_intensity INTEGER NOT NULL DEFAULT 75;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS landscape_particles BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS landscape_productivity_reactive BOOLEAN NOT NULL DEFAULT TRUE;

    CREATE TABLE IF NOT EXISTS report_attachments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_report_attachment ON report_attachments(report_id, file_id);
    CREATE INDEX IF NOT EXISTS idx_report_attachments_report ON report_attachments(report_id, sort_order);

    INSERT INTO report_attachments (report_id, file_id, sort_order, created_at)
    SELECT id, file_id, 0, created_at
    FROM reports
    WHERE file_id IS NOT NULL
    ON CONFLICT (report_id, file_id) DO NOTHING;

    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS attachment_file_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE task_blockers ADD COLUMN IF NOT EXISTS attachment_file_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE team_updates ADD COLUMN IF NOT EXISTS attachment_file_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

    ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(64);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(120);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_initials VARCHAR(4);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_username_lower ON users (LOWER(username)) WHERE username IS NOT NULL;

    CREATE TABLE IF NOT EXISTS tracking_reminders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message VARCHAR(280),
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_tracking_reminders_pair ON tracking_reminders(sender_id, recipient_id, sent_at);

    ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_step VARCHAR(32) NOT NULL DEFAULT 'welcome';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_completed_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_dismissed_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_tracking_ack_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_browser VARCHAR(24) NOT NULL DEFAULT 'chrome';

    -- ── Phase 1: Storage isolation, strict 168h retention & Marketplace schema ──
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS storage_class VARCHAR(32) NOT NULL DEFAULT 'TEMPORARY_TRANSFER';
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS storage_subdir VARCHAR(160);
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS sha256 VARCHAR(64);
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS scan_status VARCHAR(24) NOT NULL DEFAULT 'UNSCANNED';
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS scan_detail TEXT;
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS is_executable BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS source_type VARCHAR(32);
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS source_id UUID;
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS audience_scope VARCHAR(24) NOT NULL DEFAULT 'private';
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS thumbnail_storage_key VARCHAR(255);
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS promoted_from_file_id UUID;
    ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS reupload_requested_at TIMESTAMPTZ;

    -- Backfill expires_at on any legacy TEMPORARY_TRANSFER row missing it (168h from upload)
    UPDATE stored_files
    SET expires_at = created_at + INTERVAL '168 hours'
    WHERE storage_class = 'TEMPORARY_TRANSFER' AND expires_at IS NULL;

    -- Nullify expires_at on any MARKETPLACE_PERMANENT row just in case
    UPDATE stored_files
    SET expires_at = NULL
    WHERE storage_class = 'MARKETPLACE_PERMANENT' AND expires_at IS NOT NULL;

    -- Database-level storage-class retention constraint
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_stored_files_retention'
      ) THEN
        ALTER TABLE stored_files ADD CONSTRAINT chk_stored_files_retention CHECK (
          (storage_class = 'TEMPORARY_TRANSFER' AND expires_at IS NOT NULL)
          OR
          (storage_class = 'MARKETPLACE_PERMANENT' AND expires_at IS NULL)
        );
      END IF;
    END $$;

    CREATE INDEX IF NOT EXISTS idx_stored_files_class_expires ON stored_files(storage_class, expires_at) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_stored_files_source ON stored_files(source_type, source_id);

    CREATE TABLE IF NOT EXISTS upload_reservations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      storage_class VARCHAR(32) NOT NULL,
      reserved_bytes INTEGER NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_upload_res_class_exp ON upload_reservations(storage_class, expires_at);

    CREATE TABLE IF NOT EXISTS file_transfers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      audience_scope VARCHAR(24) NOT NULL DEFAULT 'private',
      title VARCHAR(160) NOT NULL,
      note TEXT,
      task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
      forwarded_from_transfer_id UUID,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS file_transfer_recipients (
      transfer_id UUID NOT NULL REFERENCES file_transfers(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (transfer_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS file_transfer_files (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      transfer_id UUID NOT NULL REFERENCES file_transfers(id) ON DELETE CASCADE,
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_transfer_file ON file_transfer_files(transfer_id, file_id);

    CREATE TABLE IF NOT EXISTS file_recipients (
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (file_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS file_downloads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      via VARCHAR(32) NOT NULL DEFAULT 'direct',
      downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_file_downloads_file_user ON file_downloads(file_id, user_id);

    CREATE TABLE IF NOT EXISTS file_expiry_reminders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      window_key VARCHAR(24) NOT NULL,
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_file_expiry_reminder ON file_expiry_reminders(user_id, window_key, file_id);

    CREATE TABLE IF NOT EXISTS file_reupload_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message VARCHAR(280),
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_file_reupload_file_req ON file_reupload_requests(file_id, requester_id, sent_at);

    CREATE TABLE IF NOT EXISTS marketplace_categories (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      slug VARCHAR(64) NOT NULL UNIQUE,
      label VARCHAR(64) NOT NULL,
      icon VARCHAR(40) NOT NULL DEFAULT 'Folder',
      default_type VARCHAR(32) NOT NULL DEFAULT 'resource',
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO marketplace_categories (slug, label, icon, default_type, is_default) VALUES
      ('ai_skills', 'AI Skills', 'Sparkles', 'skill', TRUE),
      ('agent_prompts', 'Agent Prompts', 'MessageSquareCode', 'prompt', TRUE),
      ('websites', 'Websites', 'Globe', 'website', TRUE),
      ('applications', 'Applications', 'AppWindow', 'application', TRUE),
      ('browser_extensions', 'Browser Extensions', 'Puzzle', 'application', TRUE),
      ('automations', 'Automations', 'Workflow', 'workflow', TRUE),
      ('scripts', 'Scripts', 'Terminal', 'script', TRUE),
      ('tutorials', 'Tutorials', 'BookOpen', 'tutorial', TRUE),
      ('workflows', 'Workflows', 'GitBranch', 'workflow', TRUE),
      ('templates', 'Templates', 'LayoutTemplate', 'template', TRUE),
      ('resources', 'Resources', 'FolderArchive', 'resource', TRUE),
      ('experiments', 'Experiments', 'FlaskConical', 'resource', TRUE)
    ON CONFLICT (slug) DO NOTHING;

    CREATE TABLE IF NOT EXISTS marketplace_resources (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      slug VARCHAR(120) NOT NULL UNIQUE,
      title VARCHAR(160) NOT NULL,
      short_description VARCHAR(320) NOT NULL DEFAULT '',
      category_slug VARCHAR(64) NOT NULL,
      resource_type VARCHAR(32) NOT NULL DEFAULT 'resource',
      creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      attributed_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'draft',
      audience_scope VARCHAR(24) NOT NULL DEFAULT 'workspace',
      is_featured BOOLEAN NOT NULL DEFAULT FALSE,
      icon_value VARCHAR(80),
      cover_file_id UUID REFERENCES stored_files(id) ON DELETE SET NULL,
      external_url TEXT,
      repo_url TEXT,
      demo_video_url TEXT,
      duration_label VARCHAR(40),
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      compatibility_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      platforms JSONB NOT NULL DEFAULT '[]'::jsonb,
      model_compatibility JSONB NOT NULL DEFAULT '[]'::jsonb,
      prompt_template TEXT,
      prompt_variables JSONB NOT NULL DEFAULT '[]'::jsonb,
      prompt_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
      example_io JSONB NOT NULL DEFAULT '[]'::jsonb,
      has_skill_md BOOLEAN NOT NULL DEFAULT FALSE,
      markdown_body TEXT,
      install_instructions TEXT,
      usage_examples TEXT,
      requirements TEXT,
      known_limitations TEXT,
      dependencies TEXT,
      author_notes TEXT,
      current_version_id UUID,
      current_version_label VARCHAR(32),
      usage_count INTEGER NOT NULL DEFAULT 0,
      published_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mp_resources_status_cat ON marketplace_resources(status, category_slug) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS marketplace_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      version_label VARCHAR(32) NOT NULL,
      release_notes TEXT,
      restored_from_version_id UUID,
      title_snapshot VARCHAR(160) NOT NULL,
      short_description_snapshot VARCHAR(320) NOT NULL DEFAULT '',
      markdown_snapshot TEXT,
      install_instructions_snapshot TEXT,
      usage_examples_snapshot TEXT,
      requirements_snapshot TEXT,
      dependencies_snapshot TEXT,
      compatibility_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      platforms_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      model_compatibility_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      known_limitations_snapshot TEXT,
      author_notes_snapshot TEXT,
      prompt_template_snapshot TEXT,
      prompt_variables_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      prompt_steps_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      example_io_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
      external_url_snapshot TEXT,
      repo_url_snapshot TEXT,
      demo_video_url_snapshot TEXT,
      created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_mp_version_per_resource ON marketplace_versions(resource_id, version_label);

    CREATE TABLE IF NOT EXISTS marketplace_version_files (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      version_id UUID NOT NULL REFERENCES marketplace_versions(id) ON DELETE CASCADE,
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE RESTRICT,
      role VARCHAR(24) NOT NULL DEFAULT 'asset',
      sha256 VARCHAR(64),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_mp_version_file ON marketplace_version_files(version_id, file_id);

    CREATE TABLE IF NOT EXISTS marketplace_draft_files (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      file_id UUID NOT NULL REFERENCES stored_files(id) ON DELETE CASCADE,
      role VARCHAR(24) NOT NULL DEFAULT 'asset',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_mp_draft_file ON marketplace_draft_files(resource_id, file_id);

    CREATE TABLE IF NOT EXISTS marketplace_bookmarks (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS marketplace_subscriptions (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS marketplace_user_downloads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      version_id UUID NOT NULL REFERENCES marketplace_versions(id) ON DELETE CASCADE,
      version_label VARCHAR(32) NOT NULL,
      downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mp_user_downloads_user_res ON marketplace_user_downloads(user_id, resource_id, downloaded_at DESC);

    CREATE TABLE IF NOT EXISTS marketplace_prompt_presets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      name VARCHAR(80) NOT NULL,
      values_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS marketplace_collections (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(80) NOT NULL,
      description VARCHAR(240),
      icon VARCHAR(40) NOT NULL DEFAULT 'Folder',
      visibility VARCHAR(24) NOT NULL DEFAULT 'private',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS marketplace_collection_items (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      collection_id UUID NOT NULL REFERENCES marketplace_collections(id) ON DELETE CASCADE,
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_mp_collection_item ON marketplace_collection_items(collection_id, resource_id);

    CREATE TABLE IF NOT EXISTS marketplace_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id UUID,
      kind VARCHAR(24) NOT NULL DEFAULT 'discussion',
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS marketplace_usage_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      resource_id UUID NOT NULL REFERENCES marketplace_resources(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action VARCHAR(32) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS marketplace_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(160) NOT NULL,
      description TEXT NOT NULL,
      requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
      category_slug VARCHAR(64) NOT NULL DEFAULT 'resources',
      priority VARCHAR(16) NOT NULL DEFAULT 'normal',
      target_date VARCHAR(10),
      status VARCHAR(24) NOT NULL DEFAULT 'requested',
      linked_resource_id UUID REFERENCES marketplace_resources(id) ON DELETE SET NULL,
      converted_task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
      attachment_file_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS marketplace_request_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      request_id UUID NOT NULL REFERENCES marketplace_requests(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Project Collaborations
    CREATE TABLE IF NOT EXISTS projects (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(160) NOT NULL,
      description TEXT,
      category VARCHAR(64) NOT NULL DEFAULT 'general',
      creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      required_people INTEGER NOT NULL DEFAULT 3,
      status VARCHAR(24) NOT NULL DEFAULT 'active',
      due_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, created_at);

    CREATE TABLE IF NOT EXISTS project_members (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role VARCHAR(24) NOT NULL DEFAULT 'collaborator',
      status VARCHAR(24) NOT NULL DEFAULT 'invited',
      joined_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_project_member ON project_members(project_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id, status);

    CREATE TABLE IF NOT EXISTS project_tasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      linked_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_project_task ON project_tasks(project_id, task_id);

    CREATE TABLE IF NOT EXISTS project_check_ins (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_project_check_ins_project ON project_check_ins(project_id, created_at);
  `);
}
