import { StyleSheet, Text, View } from 'react-native';

import type { Category, Idea, IdeaPayload } from '../api/types';
import { Field, Input, SelectField, TextArea, ToggleRow } from './ui';
import { colors, spacing, text } from '../theme';

export interface IdeaFormValues {
  title: string;
  category_id: string;
  problem_statement: string;
  proposed_solution: string;
  target_audience: string;
  expected_impact: string;
  existing_alternatives: string;
  differentiation: string;
  required_resources: string;
  technical_requirements: string;
  expected_timeline: string;
  is_team: boolean;
  visibility: string;
  confidentiality_level: string;
  ip_declaration: boolean;
}

export const EMPTY_IDEA_FORM: IdeaFormValues = {
  title: '',
  category_id: '',
  problem_statement: '',
  proposed_solution: '',
  target_audience: '',
  expected_impact: '',
  existing_alternatives: '',
  differentiation: '',
  required_resources: '',
  technical_requirements: '',
  expected_timeline: '',
  is_team: false,
  visibility: 'private',
  confidentiality_level: 'standard',
  ip_declaration: true,
};

export function ideaToFormValues(idea: Idea): IdeaFormValues {
  return {
    title: idea.title ?? '',
    category_id: idea.category?.id ?? '',
    problem_statement: idea.problem_statement ?? '',
    proposed_solution: idea.proposed_solution ?? '',
    target_audience: idea.target_audience ?? '',
    expected_impact: idea.expected_impact ?? '',
    existing_alternatives: idea.existing_alternatives ?? '',
    differentiation: idea.differentiation ?? '',
    required_resources: idea.required_resources ?? '',
    technical_requirements: idea.technical_requirements ?? '',
    expected_timeline: idea.expected_timeline ?? '',
    is_team: Boolean(idea.is_team),
    visibility: idea.visibility || 'private',
    confidentiality_level: idea.confidentiality_level || 'standard',
    ip_declaration: Boolean(idea.ip_declaration),
  };
}

export const CORE_IDEA_FIELDS: { key: keyof IdeaFormValues; label: string }[] = [
  { key: 'problem_statement', label: 'Problem statement' },
  { key: 'proposed_solution', label: 'Proposed solution' },
  { key: 'target_audience', label: 'Target audience' },
  { key: 'expected_impact', label: 'Expected impact' },
  { key: 'differentiation', label: 'Differentiation' },
];

const VISIBILITY_OPTIONS = [
  { value: 'private', label: 'Private — only me', description: 'Visible to you and authorised reviewers only.' },
  { value: 'team', label: 'Team — team members', description: 'Share with collaborators once a team exists.' },
  { value: 'supervisors', label: 'Supervisors — assigned staff', description: 'Visible to assigned supervisors and mentors.' },
  { value: 'university', label: 'University — AUST staff reviewers', description: 'Visible to authorised university staff.' },
  { value: 'public', label: 'Public — general showcase', description: 'Non-confidential ideas only. Never allowed for confidential ideas.' },
];

const CONFIDENTIALITY_OPTIONS = [
  { value: 'standard', label: 'Standard' },
  { value: 'confidential', label: 'Confidential' },
  { value: 'highly_confidential', label: 'Highly confidential' },
];

export function validateIdeaForSubmit(values: IdeaFormValues): string | null {
  if (values.title.trim().length < 4) return 'Give your idea a title of at least 4 characters.';
  if (!values.category_id) return 'Select a category.';
  const missing = CORE_IDEA_FIELDS.filter((f) => String(values[f.key] ?? '').trim().length < 20).map((f) => f.label.toLowerCase());
  if (missing.length > 0) return `Complete the core fields before submitting: ${missing.join(', ')}.`;
  if (!values.ip_declaration) return 'Confirm the originality and IP declaration before submitting.';
  if ((values.visibility === 'public') && values.confidentiality_level !== 'standard') {
    return 'Confidential ideas cannot be made public. Choose another visibility.';
  }
  return null;
}

export function ideaFormToPayload(values: IdeaFormValues): IdeaPayload {
  const clean = (v: string) => v.trim() || null;
  return {
    title: values.title.trim(),
    category_id: values.category_id,
    problem_statement: clean(values.problem_statement),
    proposed_solution: clean(values.proposed_solution),
    target_audience: clean(values.target_audience),
    expected_impact: clean(values.expected_impact),
    existing_alternatives: clean(values.existing_alternatives),
    differentiation: clean(values.differentiation),
    required_resources: clean(values.required_resources),
    technical_requirements: clean(values.technical_requirements),
    expected_timeline: clean(values.expected_timeline),
    is_team: values.is_team,
    visibility: values.visibility || 'private',
    confidentiality_level: values.confidentiality_level || 'standard',
    ip_declaration: values.ip_declaration,
  };
}

function CharHint({ value, min = 20 }: { value: string; min?: number }) {
  const len = value.trim().length;
  const ok = len >= min;
  return (
    <Text style={[styles.counter, ok && { color: colors.emeraldDark }]}>
      {len} characters{ok ? ' ✓' : ` · ${min - len} more needed to submit`}
    </Text>
  );
}

export function IdeaFormFields({
  values,
  onChange,
  categories,
  categoriesLoading = false,
}: {
  values: IdeaFormValues;
  onChange: (patch: Partial<IdeaFormValues>) => void;
  categories: Category[];
  categoriesLoading?: boolean;
}) {
  return (
    <View>
      <Text style={styles.groupTitle}>The core idea</Text>
      <Field label="Idea title" required>
        <Input
          value={values.title}
          onChangeText={(v) => onChange({ title: v })}
          placeholder="e.g. Solar-powered cold storage for rural clinics"
          maxLength={300}
        />
      </Field>
      <SelectField
        label="Category"
        required
        value={values.category_id}
        onChange={(v) => onChange({ category_id: v })}
        options={categories.map((c) => ({ value: c.id, label: c.name, description: c.description ?? undefined }))}
        placeholder={categoriesLoading ? 'Loading categories…' : 'Select a category'}
        modalTitle="Select a category"
      />
      <Field label="Expected timeline">
        <Input
          value={values.expected_timeline}
          onChangeText={(v) => onChange({ expected_timeline: v })}
          placeholder="e.g. 9 months"
          maxLength={200}
        />
      </Field>

      <Field label="Problem statement" hint="What real problem are you solving, for whom, and why now? (min 20 characters to submit)" required>
        <TextArea
          value={values.problem_statement}
          onChangeText={(v) => onChange({ problem_statement: v })}
          placeholder="Describe the problem with evidence…"
        />
        <CharHint value={values.problem_statement} />
      </Field>
      <Field label="Proposed solution" hint="How will your innovation solve the problem? (min 20 characters to submit)" required>
        <TextArea
          value={values.proposed_solution}
          onChangeText={(v) => onChange({ proposed_solution: v })}
          placeholder="Describe your product, service or process…"
        />
        <CharHint value={values.proposed_solution} />
      </Field>
      <Field label="Target audience" hint="Who experiences the problem and who will use the solution? (min 20 characters to submit)" required>
        <TextArea
          value={values.target_audience}
          onChangeText={(v) => onChange({ target_audience: v })}
          placeholder="Primary users, beneficiaries and customers…"
          minHeight={72}
        />
        <CharHint value={values.target_audience} />
      </Field>
      <Field label="Expected impact" hint="What measurable difference will this make? (min 20 characters to submit)" required>
        <TextArea
          value={values.expected_impact}
          onChangeText={(v) => onChange({ expected_impact: v })}
          placeholder="Social, economic, environmental or academic impact…"
          minHeight={80}
        />
        <CharHint value={values.expected_impact} />
      </Field>

      <Text style={styles.groupTitle}>Research &amp; feasibility</Text>
      <Field label="Existing alternatives">
        <TextArea
          value={values.existing_alternatives}
          onChangeText={(v) => onChange({ existing_alternatives: v })}
          placeholder="What do people do today instead? Who else is solving this?"
          minHeight={72}
        />
      </Field>
      <Field label="Differentiation" hint="What makes your approach meaningfully different? (min 20 characters to submit)" required>
        <TextArea
          value={values.differentiation}
          onChangeText={(v) => onChange({ differentiation: v })}
          placeholder="Your unique advantage or insight…"
          minHeight={72}
        />
        <CharHint value={values.differentiation} />
      </Field>
      <Field label="Required resources">
        <TextArea
          value={values.required_resources}
          onChangeText={(v) => onChange({ required_resources: v })}
          placeholder="Equipment, funding, lab access, partnerships…"
          minHeight={72}
        />
      </Field>
      <Field label="Technical requirements">
        <TextArea
          value={values.technical_requirements}
          onChangeText={(v) => onChange({ technical_requirements: v })}
          placeholder="Skills, technologies, infrastructure…"
          minHeight={72}
        />
      </Field>

      <Text style={styles.groupTitle}>Visibility &amp; confidentiality</Text>
      <SelectField
        label="Who can see this idea?"
        hint="Confidential ideas are never made public."
        value={values.visibility}
        onChange={(v) => onChange({ visibility: v })}
        options={VISIBILITY_OPTIONS}
        modalTitle="Idea visibility"
      />
      <SelectField
        label="Confidentiality level"
        value={values.confidentiality_level}
        onChange={(v) => onChange({ confidentiality_level: v })}
        options={CONFIDENTIALITY_OPTIONS}
        modalTitle="Confidentiality level"
      />
      <ToggleRow
        label="Team idea"
        description="I plan to invite collaborators to this project."
        value={values.is_team}
        onValueChange={(v) => onChange({ is_team: v })}
      />
      <View style={styles.ipBox}>
        <ToggleRow
          label="Originality & IP declaration"
          description="I confirm this idea is my own original work (or my team's) and I have disclosed relevant third-party IP. I understand AUST ownership terms will be agreed before incubation."
          value={values.ip_declaration}
          onValueChange={(v) => onChange({ ip_declaration: v })}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  groupTitle: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: colors.navyMid,
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  counter: { fontSize: 11.5, color: colors.faint, marginTop: 5, fontWeight: '600' },
  ipBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
});
