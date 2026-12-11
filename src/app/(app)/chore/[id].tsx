import { useLocalSearchParams } from 'expo-router';

import { ChoreEditor } from '@/features/chores/ChoreEditor';
import { FormColumn } from '@/design/FormColumn';

export default function EditChoreRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <FormColumn>
      <ChoreEditor choreId={id ?? null} />
    </FormColumn>
  );
}
