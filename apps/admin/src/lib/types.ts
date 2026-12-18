export type Admin = {
  id: string;
  username: string;
  email: string;
  role: string;
  status: string;
  can_edit_content: boolean;
  created_at: string;
  last_login_at: string | null;
};

export type Dashboard = {
  admin: Admin;
  release: {
    release_id: string;
    counts: Record<string, number>;
    created_at: string | null;
  };
  stats: {
    students: number;
    active_students_7d: number;
    practice_sessions: number;
    attempts: number;
    wrong_active: number;
    open_reports: number;
  };
  recent_attempts: Array<{
    id: string;
    paper_id: string;
    paper_title: string;
    mode: string;
    status: string;
    mcq_score: number | null;
    mcq_total: number | null;
    created_at: string;
  }>;
  recent_practice: Array<{
    id: string;
    source: string;
    status: string;
    group_title: string | null;
    topic_title: string | null;
    created_at: string;
  }>;
};

export type StudentListItem = {
  id: string;
  email: string | null;
  email_masked: string | null;
  phone_masked: string | null;
  nickname: string | null;
  grade: string | null;
  region: string | null;
  target_score: number | null;
  studied_psychology: boolean | null;
  study_mode: string | null;
  exam_time: string | null;
  status: string;
  wechat_account: boolean;
  wechat_unbound: boolean;
  created_at: string;
  last_login_at: string | null;
  last_active_at: string | null;
  answered: number;
  correct: number;
  accuracy: number | null;
  practice_count: number;
  attempt_count: number;
  active_plan_count?: number;
  latest_plan_title?: string | null;
};

export type StudentList = {
  students: StudentListItem[];
  total: number;
  limit: number;
  offset: number;
};

export type StudentDetail = {
  student: {
    id: string;
    email: string | null;
    email_masked: string | null;
    phone_masked: string | null;
    nickname: string | null;
    grade: string | null;
    region: string | null;
    target_score: number | null;
    studied_psychology: boolean | null;
    study_mode: string | null;
    exam_time: string | null;
    teacher_note: string | null;
    profile_completed_at: string | null;
    status: string;
    wechat_account: boolean;
    wechat_unbound: boolean;
    created_at: string;
    last_login_at: string | null;
  };
  dashboard: {
    overview: {
      answered: number;
      correct: number;
      accuracy: number | null;
      streak_days: number;
      total_questions: number;
    };
    units: Array<{
      group_id: string;
      unit_id: string;
      title: string;
      title_en: string;
      question_count: number;
      total: number;
      answered: number;
      correct: number;
      accuracy: number | null;
    }>;
    activity: Array<{ day: string; answered: number; correct: number }>;
    continue: unknown;
  };
  sessions: Array<{
    id: string;
    source: string;
    status: string;
    score: number | null;
    group_title: string | null;
    topic_title: string | null;
    created_at: string;
    submitted_at: string | null;
    total_questions: number;
    answered: number;
    correct: number;
  }>;
  attempts: Array<{
    id: string;
    paper_id: string;
    paper_title: string;
    paper_year: number | null;
    mode: string;
    status: string;
    mcq_score: number | null;
    mcq_total: number | null;
    frq_score: number | null;
    frq_total: number | null;
    created_at: string;
    submitted_at: string | null;
  }>;
  wrong_summary: {
    learning: number;
    reviewing: number;
    mastered: number;
  };
};

export type PaperConfig = {
  format_code: string | null;
  mcq_count: number | null;
  mcq_minutes: number | null;
  frq_count: number | null;
  frq_minutes: number | null;
  frq_forms: string[];
  is_complete: number | null;
  frq_rubric_complete: number | null;
  expected_frq_points: number | null;
  notes: string | null;
};

export type Paper = {
  paper_id: string;
  admin_origin?: string | null;
  admin_updated_at?: string | null;
  year: number;
  title: string | null;
  chinese_title: string | null;
  subject_id: string;
  paper_type: string;
  source_pdf: string | null;
  question_count: number | null;
  actual_questions: number;
  mcq_count: number;
  frq_count: number;
  config: PaperConfig;
};

export type QuestionSummary = {
  question_id: string;
  paper_id?: string;
  subject_id?: string;
  admin_origin?: string | null;
  admin_updated_at?: string | null;
  source_paper_id?: string | null;
  section: string;
  number: number;
  form: string | null;
  stem: string;
  answer_source: string | null;
  answer_confidence: string | null;
  stars?: number | null;
  admin_note?: string | null;
  hidden?: boolean;
  option_count: number;
  correct_count: number;
};

export type AdminQuestionListItem = QuestionSummary & {
  paper_type: string | null;
  paper_title: string | null;
  paper_chinese_title: string | null;
  year: number | null;
  unit_ids?: string[];
};

export type AdminQuestionUnit = {
  unit_id: string;
  title: string;
  bundle_paper_id: string;
};

export type AdminQuestionListResponse = {
  questions: AdminQuestionListItem[];
  total: number;
  limit: number;
  offset: number;
  units: AdminQuestionUnit[];
};

export type PaperDetail = Omit<Paper, "actual_questions" | "mcq_count" | "frq_count"> & {
  config: PaperConfig;
  questions: QuestionSummary[];
  practice?: {
    group_id: string;
    unit_id: string;
    mapped: number;
    usable: number;
    excluded: number;
  } | null;
};

export type QuestionOption = {
  question_id: string;
  label: string;
  admin_origin?: string | null;
  admin_updated_at?: string | null;
  content: string;
  sort_order: number;
  is_correct: number;
  explanation: string | null;
  ai_explanation: string | null;
};

export type QuestionAsset = {
  asset_id: string;
  question_id: string;
  option_label: string | null;
  kind: string;
  path: string;
  url?: string | null;
  page: number | null;
  bbox: string | null;
  description?: string | null;
  title?: string | null;
};

export type QuestionConceptLink = {
  link_id: number;
  question_id: string;
  concept_id: string;
  canonical_name: string | null;
  relation_type: "core" | "supporting" | "confusable";
  option_label: string | null;
  confidence: number | null;
  evidence: string | null;
  rationale: string | null;
  topic: string | null;
  ap_unit: string | null;
  weight: number | null;
  weight_tier?: string | null;
  admin_origin?: string | null;
  admin_updated_at?: string | null;
};

export type QuestionMediaOverride = {
  path: string;
  title: string;
  page?: number | null;
};

export type QuestionPlacement = {
  unit_ids: string[];
  units?: Array<{ unit_id: string; title?: string; bundle_paper_id?: string | null }>;
  topics: Array<{
    topic_id: string;
    unit_id: string;
    code: string;
    title_zh: string;
    title_en: string;
    is_primary?: number;
    sort_order?: number;
  }>;
  editable: boolean;
};

export type QuestionDetail = {
  question_id: string;
  paper_id: string;
  subject_id?: string;
  section: string;
  number: number;
  form: string | null;
  stem: string;
  context: string | null;
  correct_answer: string | null;
  answer_text: string | null;
  answer_source: string | null;
  answer_confidence: string | null;
  stars?: number | null;
  admin_note?: string | null;
  hidden?: boolean;
  options: QuestionOption[];
  assets: QuestionAsset[];
  concepts: QuestionConceptLink[];
  placement?: QuestionPlacement;
  media_overrides?: {
    figure: QuestionMediaOverride | null;
    table: QuestionMediaOverride | null;
  };
  admin_origin?: string | null;
  admin_updated_at?: string | null;
};

export type Concept = {
  cluster_id: string;
  subject_id?: string;
  admin_origin?: string | null;
  admin_updated_at?: string | null;
  canonical_name: string;
  description: string | null;
  ap_unit: string | null;
  topic: string | null;
  status: string;
  weight: number;
  weight_tier: string | null;
  member_count: number;
  canonical_kp_id: string | null;
};

export type ConceptDetail = Concept & {
  members: Array<{
    kp_id: string;
    name: string;
    plain_en: string | null;
    definition_quote: string | null;
    book_id: string;
    section_id: string;
    subheading: string | null;
    confidence: number | null;
  }>;
};

export type KnowledgePoint = {
  kp_id: string;
  subject_id?: string;
  admin_origin?: string | null;
  admin_updated_at?: string | null;
  book_id: string;
  section_id: string;
  subheading: string | null;
  name: string;
  plain_en: string | null;
  definition_quote: string | null;
  status: string;
  confidence: number | null;
  weight: number;
  weight_tier: string | null;
  concept_cluster_id: string | null;
};

export type Release = {
  release_id: string;
  subjects: string[];
  merged: boolean;
  created_at: string | null;
  counts: Record<string, number>;
  counts_by_subject: Record<string, Record<string, number>>;
  active: boolean;
};

export type ReleaseJob = {
  id: string;
  release_id: string;
  status: string;
  log: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

export type AuditLog = {
  id: string;
  admin_id: string | null;
  admin_username: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: unknown;
  ip: string | null;
  created_at: string;
};

export type ActivationCodeBatch = {
  id: string;
  scope_type: "all" | "subject" | "paper" | "unit";
  subject_ids: string[];
  target_ids: string[];
  permanent: boolean;
  duration_days: number | null;
  expires_on: string | null;
  count: number;
  used: number;
  voided: number;
  available: number;
  status: string;
  note: string | null;
  created_at: string;
  voided_at: string | null;
};

export type ActivationCode = {
  id: string;
  batch_id: string;
  hint: string;
  status: string;
  used_count: number;
  max_uses: number;
  created_at: string;
  last_used_at: string | null;
  voided_at: string | null;
};


export type KnowledgeGraphNodeType = "branch" | "concept" | "supplement";

export type KnowledgeGraphSupplement = {
  id: string;
  name: string;
  definition: string;
  source: string;
  review_status: string;
};

export type KnowledgeGraphEditorNode = {
  id: string;
  label: string;
  type: KnowledgeGraphNodeType;
  concept_id?: string | null;
  concept_name?: string | null;
  definition?: string | null;
  tier?: string | null;
  supplement?: KnowledgeGraphSupplement | null;
  children: KnowledgeGraphEditorNode[];
};

export type KnowledgeGraphTopicOption = {
  topic_code: string;
  topic_id: string | null;
  title_en: string;
  title_zh: string;
  kind: string;
  has_mindmap: boolean;
  has_draft: boolean;
  revision: number;
  node_count: number;
};

export type KnowledgeGraphUnitOption = {
  unit_id: string;
  group_id: string;
  title: string;
  title_en: string;
  topics: KnowledgeGraphTopicOption[];
};

export type KnowledgeGraphUnitsResponse = {
  units: KnowledgeGraphUnitOption[];
  can_edit: boolean;
};

export type KnowledgeGraphTopicPayload = {
  unit_id: string;
  group_id: string;
  topic_code: string;
  title_en: string;
  title_zh: string;
  source: "release" | "draft";
  revision: number;
  node_count: number;
  tree: KnowledgeGraphEditorNode;
  duplicate_concept_ids: string[];
  duplicate_labels: string[];
  unresolved_concept_ids: string[];
  can_edit: boolean;
};

export type KnowledgeGraphSaveResult = {
  ok: boolean;
  revision: number;
  node_count: number;
  duplicate_concept_ids: string[];
  duplicate_labels: string[];
};

export type KnowledgeGraphSearchResult = {
  kind: "concept" | "supplement";
  concept_id: string;
  name: string;
  definition: string;
  tier?: string | null;
  topic_code?: string | null;
  source: string;
  review_status?: string | null;
};

export type KnowledgeGraphSearchResponse = {
  results: KnowledgeGraphSearchResult[];
  total: number;
};

export type KnowledgeGraphCustomConcept = {
  concept_id: string;
  name: string;
  definition: string;
  source: string;
  review_status: string;
  unit_id: string;
  topic_code: string | null;
};


export type AdminSubject = {
  subject_id: string;
  name: string;
  name_zh: string;
  enabled: boolean;
};

// ---------------------------------------------------------------------------
// Study plans / classroom homeworks
// ---------------------------------------------------------------------------
export type ClassroomHomework = {
  id: string;
  subject_id: string;
  title: string;
  note: string;
  note_visible: boolean;
  note_preview: string;
  unit_id: string | null;
  unit_title: string | null;
  topic_id: string | null;
  topic_code: string | null;
  topic_title: string | null;
  question_count: number;
  status: string;
  version: number;
  content_release_id: string | null;
  created_at: string;
  updated_at: string;
  used_in_plans?: number;
  plan_titles?: string[];
};

export type ClassroomHomeworkDetail = ClassroomHomework & {
  questions: Array<
    QuestionDetail & {
      sort_order: number;
      stars?: number | null;
      missing?: boolean;
    }
  >;
};

export type ClassroomHomeworkList = {
  homeworks: ClassroomHomework[];
  total: number;
  limit: number;
  offset: number;
};

export type StudyTaxonomyTopic = {
  topic_id: string;
  group_id: string;
  unit_id: string;
  code: string;
  title_zh: string;
  title_en: string;
  kind: string;
  sort_order: number;
  question_count: number;
};

export type StudyTaxonomyUnit = {
  unit_id: string;
  title: string;
  title_en?: string | null;
  topics: StudyTaxonomyTopic[];
};

export type StudyTaxonomy = {
  units: StudyTaxonomyUnit[];
  topics: StudyTaxonomyTopic[];
};

export type StudyPlan = {
  id: string;
  subject_id: string;
  title: string;
  note: string;
  category: string | null;
  color: string;
  status: string;
  version: number;
  item_count: number;
  created_at: string;
  updated_at: string;
  active_assignment_count?: number;
};

export type StudyPlanItem = {
  id: string;
  position: number;
  title: string;
  homework_id: string;
  homework_title: string;
  homework_status: string;
  question_count: number;
};

export type StudyPlanDetail = StudyPlan & {
  items: StudyPlanItem[];
  active_assignment_count: number;
};

export type StudyPlanList = {
  plans: StudyPlan[];
  total: number;
  limit: number;
  offset: number;
};

export type StudyScheduleDay = {
  date: string;
  day_index: number;
  item_count: number;
  items: Array<{ title: string; homework_id: string }>;
};

export type StudySchedulePreview = {
  start_date: string;
  end_date: string;
  total_days: number;
  task_days: number;
  rest_days: number;
  total_items: number;
  max_items_per_day: number;
  days: StudyScheduleDay[];
};

export type StudyAssignmentStudent = {
  id: string;
  nickname: string | null;
  email_masked: string | null;
  phone_masked: string | null;
};

export type StudyAssignment = {
  id: string;
  plan_id: string;
  plan_title: string;
  subject_id: string;
  source?: string;
  class_id?: string | null;
  class_name?: string | null;
  visible?: boolean;
  student: StudyAssignmentStudent | null;
  start_date: string;
  end_date: string;
  status: string;
  total_items: number;
  completed_items: number;
  total_questions: number;
  answered_questions: number;
  overdue_task_days: number;
  current_task: { id: string; title: string; study_date: string } | null;
  created_at: string;
};

export type StudyAssignmentList = {
  assignments: StudyAssignment[];
  total: number;
  limit: number;
  offset: number;
};

export type StudyAssignmentDetail = {
  id: string;
  plan_id: string;
  plan_title: string;
  student: StudyAssignmentStudent | null;
  start_date: string;
  end_date: string;
  status: string;
  total_items: number;
  completed_items: number;
  total_questions: number;
  answered_questions: number;
  tasks: Array<{
    id: string;
    title: string;
    homework_title: string;
    study_date: string;
    day_index: number;
    status: string;
    question_count: number;
    answered_question_count: number;
    correct_count: number;
    overdue: boolean;
  }>;
};

export type AdminClass = {
  id: string;
  subject_id: string;
  name: string;
  note: string;
  status: string;
  student_count: number;
  plan_count: number;
  created_at: string;
  updated_at: string;
};

export type AdminClassMember = StudyAssignmentStudent & {
  joined_at: string;
};

export type AdminClassPlanAssignment = {
  id: string;
  class_id: string;
  plan_id: string;
  plan_title: string;
  plan_color: string;
  start_date: string;
  end_date: string;
  study_dates: string[];
  status: string;
  student_count: number;
  completed_students: number;
  total_items: number;
  completed_items: number;
  created_at: string;
};

export type AdminClassDetail = AdminClass & {
  students: AdminClassMember[];
  plan_assignments: AdminClassPlanAssignment[];
};

export type AdminClassList = {
  classes: AdminClass[];
  total: number;
  limit: number;
  offset: number;
};

export type ClassPlanSchedulePreview = {
  start_date: string;
  end_date: string;
  total_items: number;
  total_questions: number;
  days: Array<{
    date: string;
    day_index: number;
    item_count: number;
    items: Array<{ title: string; homework_id: string }>;
  }>;
};

// ---------------------------------------------------------------------------
// Teacher Q&A
// ---------------------------------------------------------------------------
export type AdminQaReply = {
  id: string;
  author_type: "student" | "teacher";
  is_teacher: boolean;
  author_name: string;
  content: string;
  created_at: string;
};

export type AdminQaStudent = {
  id: string;
  nickname: string | null;
  email_masked: string | null;
  phone_masked: string | null;
};

export type AdminQaThread = {
  id: string;
  subject_id: string;
  question_id: string;
  question_stem: string;
  content: string;
  plan_title: string | null;
  task_title: string | null;
  homework_title: string | null;
  created_at: string;
  last_reply_at: string;
  last_message: string;
  reply_count: number;
  teacher_replied: boolean;
  unread: boolean;
  student: AdminQaStudent;
  replies?: AdminQaReply[];
};

export type AdminQaThreadList = {
  threads: AdminQaThread[];
  total: number;
  limit: number;
  offset: number;
};

export type SelfQuestionImportRow = {
  row_number: number;
  question_id: string;
  number: number;
  action: "create" | "update" | "unchanged";
  stem: string;
  correct_answer: string;
  option_count: number;
  self_code: string | null;
  warnings: string[];
};

export type SelfQuestionImportSummary = {
  total: number;
  create: number;
  update: number;
  unchanged: number;
};

export type SelfQuestionImportPreview = {
  subject_id: string;
  paper_id: string;
  paper_title: string;
  paper_exists: boolean;
  paper_type: string | null;
  summary: SelfQuestionImportSummary;
  rows: SelfQuestionImportRow[];
  warnings: string[];
};

export type SelfQuestionImportResult = {
  subject_id: string;
  paper_id: string;
  paper_title: string;
  summary: SelfQuestionImportSummary;
};

export type AdminQuestionReportQuestion = {
  question_id: string;
  paper_id: string;
  section: string;
  number: number;
  stem: string;
  correct_answer: string | null;
  answer_text: string | null;
  options: Array<{
    label: string;
    content: string;
    is_correct: boolean;
  }>;
};

export type AdminQuestionReport = {
  id: string;
  question_id: string;
  reason: string;
  detail: string | null;
  selected_label: string | null;
  status: "open" | "resolved" | "ignored";
  created_at: string;
  resolved_at: string | null;
  content_release_id: string | null;
  attempt_id: string | null;
  practice_session_id: string | null;
  reporter: {
    nickname: string | null;
    email_masked: string | null;
    phone_masked: string | null;
  };
  question: AdminQuestionReportQuestion | null;
};

export type AdminQuestionReportList = {
  reports: AdminQuestionReport[];
  total: number;
  limit: number;
  offset: number;
  counts: {
    open: number;
    resolved: number;
    ignored: number;
    total: number;
  };
};
