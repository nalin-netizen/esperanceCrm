-- ============================================================================
-- Esperance Operating System (EOS)
-- Migration 0027: Harden SECURITY DEFINER search_path & Replace Permissive
--                 Self-Service RLS Policies to Prevent State/Approval Forgery
-- ============================================================================

-- 1. Fix missing SET search_path on generate_employee_code()
CREATE OR REPLACE FUNCTION public.generate_employee_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix TEXT := 'ESP-E-';
  v_pad INTEGER := 4;
  v_seq BIGINT;
BEGIN
  SELECT COALESCE(NULLIF(trim(employee_id_prefix), ''), 'ESP-E-'), COALESCE(employee_id_padding, 4)
    INTO v_prefix, v_pad
  FROM public.company_document_settings
  WHERE singleton_key = 'default'
  LIMIT 1;

  v_seq := nextval('public.employee_code_seq');
  RETURN v_prefix || LPAD(v_seq::TEXT, GREATEST(3, v_pad), '0');
END;
$$;

-- 2. Employee ID Cards: only Admin/HR can insert/update/delete; employees request replacements via backend service
DROP POLICY IF EXISTS employee_id_cards_write ON public.employee_id_cards;
CREATE POLICY employee_id_cards_admin_hr_write ON public.employee_id_cards FOR ALL
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));

-- 3. HR Letters: employees can only acknowledge issued letters on their own row; cannot forge/insert/delete
DROP POLICY IF EXISTS hr_letters_write ON public.hr_letters;
CREATE POLICY hr_letters_admin_hr_insert ON public.hr_letters FOR INSERT
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));
CREATE POLICY hr_letters_admin_hr_delete ON public.hr_letters FOR DELETE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));
CREATE POLICY hr_letters_update ON public.hr_letters FOR UPDATE
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'issued')
    )
  )
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'acknowledged')
    )
  );

-- 4. Reimbursement Claims: employees insert pending claims only, cannot self-approve or delete
DROP POLICY IF EXISTS reimbursement_claims_write ON public.reimbursement_claims;
CREATE POLICY reimbursement_claims_insert ON public.reimbursement_claims FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'pending')
    )
  );
CREATE POLICY reimbursement_claims_update_delete ON public.reimbursement_claims FOR UPDATE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));
CREATE POLICY reimbursement_claims_delete ON public.reimbursement_claims FOR DELETE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

-- 5. Employee Documents: employees can only insert pending uploads; cannot verify or approve themselves
DROP POLICY IF EXISTS employee_documents_write ON public.employee_documents;
CREATE POLICY employee_documents_insert ON public.employee_documents FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND verification_status = 'pending')
    )
  );
CREATE POLICY employee_documents_update ON public.employee_documents FOR UPDATE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));
CREATE POLICY employee_documents_delete ON public.employee_documents FOR DELETE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

-- 6. Resignations & Exit Checklist: prevent self-approval or self-clearance forgery
DROP POLICY IF EXISTS resignations_all ON public.resignations;
CREATE POLICY resignations_insert ON public.resignations FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'submitted')
    )
  );
CREATE POLICY resignations_update ON public.resignations FOR UPDATE
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'submitted')
    )
  )
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'withdrawn')
    )
  );
CREATE POLICY resignations_delete ON public.resignations FOR DELETE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) = 'admin');

DROP POLICY IF EXISTS exit_checklist_all ON public.exit_checklist_items;
CREATE POLICY exit_checklist_write ON public.exit_checklist_items FOR ALL
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager'));

-- 7. Appraisals & Trainings: employees cannot self-write appraisals or falsify ratings
DROP POLICY IF EXISTS performance_appraisals_all ON public.performance_appraisals;
CREATE POLICY performance_appraisals_write ON public.performance_appraisals FOR ALL
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR ((SELECT public.app_role()) IN ('manager', 'ops_manager') AND public.is_my_report(employee_id))
    )
  )
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR ((SELECT public.app_role()) IN ('manager', 'ops_manager') AND public.is_my_report(employee_id))
    )
  );

DROP POLICY IF EXISTS employee_trainings_all ON public.employee_trainings;
CREATE POLICY employee_trainings_admin_hr ON public.employee_trainings FOR ALL
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));
CREATE POLICY employee_trainings_self_complete ON public.employee_trainings FOR UPDATE
  USING ((SELECT public.app_is_active()) AND employee_id = (SELECT auth.uid()) AND status IN ('assigned', 'in_progress'))
  WITH CHECK ((SELECT public.app_is_active()) AND employee_id = (SELECT auth.uid()) AND status = 'completed');

-- 8. Profile Update Requests, Comp-Off Requests & Leave Transactions
DROP POLICY IF EXISTS employee_profile_requests_insert ON public.employee_profile_requests;
CREATE POLICY employee_profile_requests_insert ON public.employee_profile_requests FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (employee_id = (SELECT auth.uid()) AND status = 'pending')
    )
  );

DROP POLICY IF EXISTS employee_profile_requests_update ON public.employee_profile_requests;
CREATE POLICY employee_profile_requests_update ON public.employee_profile_requests FOR UPDATE
  USING ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'))
  WITH CHECK ((SELECT public.app_is_active()) AND (SELECT public.app_role()) IN ('admin', 'hr'));

DROP POLICY IF EXISTS comp_off_requests_insert ON public.comp_off_requests;
CREATE POLICY comp_off_requests_insert ON public.comp_off_requests FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR (user_id = (SELECT auth.uid()) AND status = 'pending')
    )
  );

DROP POLICY IF EXISTS comp_off_requests_update ON public.comp_off_requests;
CREATE POLICY comp_off_requests_update ON public.comp_off_requests FOR UPDATE
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  )
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  );

DROP POLICY IF EXISTS leave_transactions_insert ON public.leave_transactions;
CREATE POLICY leave_transactions_insert ON public.leave_transactions FOR INSERT
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'hr')
      OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
    )
  );

-- 9. Attendance / Leave / Arrangement / Correction Request Status Guards (prevent employee self-approval)
DO $$
DECLARE
  req_tbl TEXT;
BEGIN
  FOREACH req_tbl IN ARRAY ARRAY['leave_requests', 'work_arrangements', 'attendance_corrections']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I;', req_tbl, req_tbl);
    EXECUTE format($pol$
      CREATE POLICY %I_insert ON public.%I FOR INSERT
      WITH CHECK (
        (SELECT public.app_is_active()) AND (
          (SELECT public.app_role()) IN ('admin', 'hr')
          OR (user_id = (SELECT auth.uid()) AND status = 'pending')
        )
      );
    $pol$, req_tbl, req_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I;', req_tbl, req_tbl);
    EXECUTE format($pol$
      CREATE POLICY %I_update ON public.%I FOR UPDATE
      USING (
        (SELECT public.app_is_active()) AND (
          (user_id = (SELECT auth.uid()) AND status = 'pending')
          OR (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
          OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
        )
      )
      WITH CHECK (
        (SELECT public.app_is_active()) AND (
          (user_id = (SELECT auth.uid()) AND status = 'cancelled')
          OR (SELECT public.app_role()) IN ('admin', 'hr', 'ops_manager')
          OR ((SELECT public.app_role()) = 'manager' AND public.is_my_report(user_id))
        )
      );
    $pol$, req_tbl, req_tbl);
  END LOOP;
END $$;

-- 10. Client Transfers: enforce state/actor guard on UPDATE
DROP POLICY IF EXISTS transfers_update ON public.client_transfers;
CREATE POLICY transfers_update ON public.client_transfers FOR UPDATE
  USING (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR public.can_approve_transfer(id)
      OR (to_handler_id = (SELECT auth.uid()) AND status IN ('pending_acceptance'))
      OR (initiated_by = (SELECT auth.uid()) AND status IN ('pending_approval', 'pending_acceptance'))
    )
  )
  WITH CHECK (
    (SELECT public.app_is_active()) AND (
      (SELECT public.app_role()) IN ('admin', 'ops_manager')
      OR public.can_approve_transfer(id)
      OR (to_handler_id = (SELECT auth.uid()) AND status IN ('accepted', 'rejected'))
      OR (initiated_by = (SELECT auth.uid()) AND status = 'cancelled')
    )
  );
