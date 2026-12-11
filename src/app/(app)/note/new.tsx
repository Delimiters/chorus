import { NewNoteScreen } from '@/features/notes/NewNoteScreen';
import { FormColumn } from '@/design/FormColumn';

export default function NewNoteRoute() {
  return (
    <FormColumn>
      <NewNoteScreen />
    </FormColumn>
  );
}
