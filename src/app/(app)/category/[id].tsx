import { useLocalSearchParams } from 'expo-router';

import { CategoryEditor } from '@/features/house/CategoryEditor';
import { FormColumn } from '@/design/FormColumn';

export default function EditCategoryRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <FormColumn>
      <CategoryEditor categoryId={id ?? null} />
    </FormColumn>
  );
}
