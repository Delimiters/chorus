import { useLocalSearchParams } from 'expo-router';

import { RoutineEditor } from '@/features/routines/RoutineEditor';
import { FormColumn } from '@/design/FormColumn';

export default function EditRoutineRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <FormColumn>
      <RoutineEditor itemId={id ?? null} />
    </FormColumn>
  );
}
