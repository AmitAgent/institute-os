-- Removes understanding evidence (Phase 63, ADR-0068). DATA LOSS: all evidence, teacher observations, retention checks,
-- AI rating suggestions, common-mistake summaries, next-step decisions and the insight settings. Practice attempts
-- stay. Run by hand, then delete the 0074 row from drizzle.__drizzle_migrations.
DROP TABLE assessment_evidence;
DROP TABLE rating_suggestions;
DROP TABLE learning_recommendations;
DROP TABLE misconception_summaries;
DROP TABLE retention_checks;
DROP TABLE teacher_observations;
DROP TABLE insight_settings;
DROP FUNCTION assessment_evidence_guard();
DROP FUNCTION teacher_observations_guard();
DROP FUNCTION insight_decision_guard();
DROP FUNCTION retention_checks_guard();
DELETE FROM education_ai_usage WHERE purpose = 'suggest_rating';
ALTER TABLE education_ai_usage DROP CONSTRAINT education_ai_usage_purpose_valid;
ALTER TABLE education_ai_usage ADD CONSTRAINT education_ai_usage_purpose_valid CHECK (purpose IN ('structure_note', 'suggest_objectives', 'draft_activity'));
UPDATE assistant_usage SET tool_names = array_remove(array_remove(tool_names, 'conceptInsights'), 'studentConcepts');
ALTER TABLE assistant_usage DROP CONSTRAINT assistant_usage_tools_valid;
ALTER TABLE assistant_usage ADD CONSTRAINT assistant_usage_tools_valid CHECK (tool_names <@ ARRAY['attendanceSummary', 'absentStudents', 'pendingFees', 'collections', 'examResults', 'pendingApprovals', 'overdueTasks', 'proposeAbsenceAlert', 'proposeTask', 'openScreen', 'explainFeature', 'suggestSettings', 'whatCanYouDo', 'runReport', 'prepareAction', 'studentProfile', 'guardianContact', 'studentStrength', 'newAdmissions', 'batchRoster', 'batchSeats', 'enquiryList', 'dueFollowups', 'applicationsPending', 'admissionsFunnel', 'studentFees', 'feeDefaulters', 'collectionsByMethod', 'outstandingByBranchProgram', 'concessionsActive', 'refundsPending', 'expenses', 'cashbookToday', 'moneyInOut', 'onlinePayments', 'studentAttendance', 'lowAttendance', 'missingRegisters', 'groupAttendanceTrend', 'studentResult', 'studentTrend', 'toppers', 'marksPending', 'resultsUnpublished', 'reportCardsPending', 'staffToday', 'staffContact', 'leaveBalance', 'coverToday', 'teacherOf', 'timetableToday', 'syllabusProgress', 'lessonsToday', 'coverageSummary', 'openRequests', 'familyHistory', 'noticesRecent', 'messageFailures', 'todaySummary', 'monthSummary']::text[] AND cardinality(tool_names) <= 3);
