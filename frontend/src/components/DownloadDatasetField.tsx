import type { DownloadInput } from '../schemas/football'
import { SearchableSelect } from './common/SearchableSelect'

type Dataset = DownloadInput['dataset']

export default function DownloadDatasetField({ dataset, disabled, onChange }: {
  dataset: Dataset
  disabled: boolean
  onChange: (dataset: Dataset) => void
}) {
  return <SearchableSelect<Dataset> label="Data" value={dataset} disabled={disabled} onChange={onChange}
    options={[{ value: 'matches', label: 'Matches' }, { value: 'teams', label: 'Teams' }]} />
}
