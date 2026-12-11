import { ChoreEditor } from '@/features/chores/ChoreEditor';
import { FormColumn } from '@/design/FormColumn';

export default function NewChoreRoute() {
  return (
    <FormColumn>
      <ChoreEditor choreId={null} />
    </FormColumn>
  );
}
