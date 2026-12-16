import { useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiError } from '../../api/client'
import EmptyState from '../../components/EmptyState/EmptyState'
import Loading from '../../components/Loading/Loading'
import Page from '../../components/Page/Page'
import type { BuilderFieldError, SkillSaved, SkillSummary, Steward } from '../admin/types'
import {
  builderFieldErrors,
  skillZipHref,
  useDeleteSkill,
  useImportSkill,
  useSaveSkill,
  useSkill,
  useSkills,
  useStewards,
} from './queries'
import shared from '../admin/shared.module.css'
import tags from './stewards.module.css'
import cat from './StewardsView.module.css'
import styles from './SkillsView.module.css'

/** `#/stewards/skills/new`: the server refuses this as a skill name, so the route is free. */
export const NEW_SKILL = 'new'

const SKILL_MD = 'SKILL.md'

/** What a new skill starts as: the front matter every Agent Skill carries, and a body to replace. */
export const SKILL_TEMPLATE = `---
name: my-skill
description: What this skill is for and when a steward should use it.
---

# My skill

Write the steps, checks and facts the steward should follow here.
Put longer reference material in further files and say here when to read them.
`

/** Tools that let a steward run a skill's scripts on a PC. */
const SCRIPT_TOOLS = ['powershell_exec', 'shell_exec']

const skillHref = (name: string) => `/stewards/skills/${encodeURIComponent(name)}`

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** One sentence on what saving did to the stewards that use the skill, or `null` when none do. */
export function affectedNote(affected: string[], titleOf: (id: string) => string): string | null {
  if (affected.length === 0) return null
  const names = affected.map(titleOf).join(', ')
  return (
    `${affected.length === 1 ? 'This steward reads' : 'These stewards read'} the new version from their next run: ${names}. ` +
    'Any that was allowed to make changes now only reports what it would do, until someone allows it again.'
  )
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return 'Sign in to the dashboard to do this. A personal access token, an OAuth token or the shared operator token cannot.'
    }
    if (err.message) return err.message
  }
  return fallback
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result ?? '')
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('could not read the file'))
    reader.readAsDataURL(file)
  })
}

function SkillCard({ skill, titleOf }: { skill: SkillSummary; titleOf: (id: string) => string }) {
  return (
    <li className={cat.card}>
      <div className={cat.cardHead}>
        <Link to={skillHref(skill.name)} className={cat.cardTitle}>
          {skill.name}
        </Link>
        {skill.source === 'imported' && <span className={`${tags.tag} ${tags.toneNeutral}`}>Imported</span>}
      </div>
      <p className={cat.cardDesc}>{skill.description}</p>
      <dl className={cat.kv}>
        <dt>Files</dt>
        <dd>{skill.files.length}</dd>
        <dt>Used by</dt>
        <dd>{skill.used_by.length === 0 ? 'no steward yet' : skill.used_by.map(titleOf).join(', ')}</dd>
      </dl>
    </li>
  )
}

/** `#/stewards/skills`: every skill, with import and a way to write a new one. */
function SkillsList() {
  const navigate = useNavigate()
  const list = useSkills()
  const stewards = useStewards()
  const importer = useImportSkill()
  const fileInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ zip: string; message: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [imported, setImported] = useState<SkillSaved | null>(null)
  const titleOf = (id: string) => stewards.data?.stewards.find((s) => s.id === id)?.title ?? id

  function send(zip: string, overwrite: boolean) {
    setProblem(null)
    importer.mutate(
      { zip, overwrite },
      {
        onSuccess: (saved) => {
          setPending(null)
          setImported(saved)
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 409) {
            setPending({ zip, message: err.message })
            return
          }
          const fields = builderFieldErrors(err)
          setProblem(fields ? fields.map((f) => `${f.field}: ${f.error}`).join(' · ') : errorText(err, 'The import failed.'))
        },
      },
    )
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImported(null)
    try {
      send(await readAsBase64(file), false)
    } catch {
      setProblem('The file could not be read.')
    }
  }

  const header = (
    <>
      <div className="ts-label">Stewards · Skills{list.data ? ` · ${list.data.skills.length}` : ''}</div>
      <h1 className={`${cat.name} kc-h1`}>Skills</h1>
      <p className={cat.verdict}>
        Knowledge a steward reads when it needs it. A skill is a folder with a SKILL.md and any further files, the same
        format Claude uses, so a skill from there imports as it is.
      </p>
    </>
  )

  return (
    <Page header={header} headerClassName={cat.head}>
      <div className="kc-swap">
        <div className={cat.toolbar}>
          <Link to="/stewards" className={tags.back} style={{ marginBottom: 0 }}>
            ← All stewards
          </Link>
          <div className={styles.actions}>
            <input
              ref={fileInput}
              type="file"
              accept=".zip,application/zip"
              className={styles.hiddenInput}
              aria-label="Skill folder as .zip"
              onChange={onFile}
            />
            <button
              type="button"
              className={shared.btn}
              onClick={() => fileInput.current?.click()}
              disabled={importer.isPending}
            >
              Import .zip
            </button>
            <button type="button" className={`${shared.btn} ${shared.btnPrimary}`} onClick={() => navigate(skillHref(NEW_SKILL))}>
              New skill
            </button>
          </div>
        </div>
        {pending && (
          <div className={shared.warnBox} role="alert">
            <p style={{ margin: '0 0 8px' }}>{pending.message}. Replace it with the imported one?</p>
            <div className={styles.actions}>
              <button type="button" className={`${shared.btn} ${shared.btnDanger}`} onClick={() => send(pending.zip, true)}>
                Replace
              </button>
              <button type="button" className={shared.btn} onClick={() => setPending(null)}>
                Keep the existing one
              </button>
            </div>
          </div>
        )}
        {problem && (
          <div className={shared.errorBox} role="alert">
            {problem}
          </div>
        )}
        {imported && (
          <div className={shared.okBox} role="status">
            Imported <Link to={skillHref(imported.name)}>{imported.name}</Link>.
            {imported.skipped && imported.skipped.length > 0
              ? ` Left out (links, binary files): ${imported.skipped.join(', ')}.`
              : ''}{' '}
            {affectedNote(imported.affected, titleOf) ?? ''}
          </div>
        )}
        {list.isLoading ? (
          <Loading className={shared.loading}>Loading…</Loading>
        ) : list.isError || !list.data ? (
          <EmptyState title="Could not load the skills" message="Something went wrong. Reload to try again." />
        ) : list.data.skills.length === 0 ? (
          <EmptyState title="No skills yet" message="Write a new one, or import a skill folder packed as a .zip." />
        ) : (
          <ul className={`${cat.grid} kc-stagger`} aria-label="Skills">
            {list.data.skills.map((s) => (
              <SkillCard key={s.name} skill={s} titleOf={titleOf} />
            ))}
          </ul>
        )}
      </div>
    </Page>
  )
}

function UsedBy({ ids, stewards }: { ids: string[]; stewards: Steward[] }) {
  if (ids.length === 0) return <p className={shared.help}>No steward lists it yet. Tick it under Skills in a steward’s editor.</p>
  return (
    <ul className={styles.users}>
      {ids.map((id) => {
        const s = stewards.find((x) => x.id === id)
        const runs = s ? s.tools.some((t) => SCRIPT_TOOLS.includes(t)) : false
        return (
          <li key={id} className={styles.user}>
            <Link to={`/stewards/${encodeURIComponent(id)}`}>{s?.title ?? id}</Link>
            <span className={`${tags.tag} ${tags.toneNeutral}`}>{runs ? 'can run its scripts' : 'reads only'}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** The editor: files on the left, the open file in the middle, how it is used on the right. */
function SkillEditor({ name, initial, usedBy }: { name: string | null; initial: Record<string, string>; usedBy: string[] }) {
  const navigate = useNavigate()
  const stewards = useStewards()
  const save = useSaveSkill(name)
  const remove = useDeleteSkill(name ?? '')
  const [files, setFiles] = useState<Record<string, string>>(initial)
  const [current, setCurrent] = useState<string>(SKILL_MD in initial ? SKILL_MD : (Object.keys(initial)[0] ?? SKILL_MD))
  const [newPath, setNewPath] = useState('')
  const [errors, setErrors] = useState<BuilderFieldError[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const all = stewards.data?.stewards.filter((s): s is Steward => s.invalid !== true) ?? []
  const titleOf = (id: string) => all.find((s) => s.id === id)?.title ?? id
  const paths = Object.keys(files).sort((a, b) => (a === SKILL_MD ? -1 : b === SKILL_MD ? 1 : a.localeCompare(b)))
  const dirty = JSON.stringify(files) !== JSON.stringify(initial)

  function addFile() {
    const path = newPath.trim().replace(/^\/+/, '')
    if (!path) return
    if (!(path in files)) setFiles({ ...files, [path]: '' })
    setCurrent(path)
    setNewPath('')
  }

  function removeFile(path: string) {
    const next = { ...files }
    delete next[path]
    setFiles(next)
    if (current === path) setCurrent(SKILL_MD)
  }

  function submit() {
    setErrors([])
    setProblem(null)
    setNote(null)
    save.mutate(files, {
      onSuccess: (saved) => {
        setNote(affectedNote(saved.affected, titleOf) ?? 'Saved.')
        if (saved.name !== name) navigate(skillHref(saved.name), { replace: true })
      },
      onError: (err) => {
        const fields = builderFieldErrors(err)
        if (fields) setErrors(fields)
        else setProblem(errorText(err, 'The skill could not be saved.'))
      },
    })
  }

  function doDelete() {
    remove.mutate(undefined, {
      onSuccess: () => navigate('/stewards/skills'),
      onError: (err) => setProblem(errorText(err, 'The skill could not be deleted.')),
    })
  }

  const header = (
    <>
      <div className="ts-label">Skill{name ? '' : ' · new'}</div>
      <div className={cat.headRow}>
        <h1 className={`${cat.name} kc-h1`}>
          <span className={cat.nameText}>{name ?? 'New skill'}</span>
        </h1>
        <div className={cat.headActions}>
          {name && (
            <a className={shared.btn} href={skillZipHref(name)} download={`${name}.zip`}>
              Download .zip
            </a>
          )}
          <button
            type="button"
            className={`${shared.btn} ${shared.btnPrimary}`}
            onClick={submit}
            disabled={save.isPending || (name !== null && !dirty)}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </>
  )

  return (
    <Page header={header} headerClassName={cat.head}>
      <div className="kc-swap">
        <Link to="/stewards/skills" className={tags.back}>
          ← All skills
        </Link>
        {errors.length > 0 && (
          <div className={shared.errorBox} role="alert">
            <ul className={tags.errorList}>
              {errors.map((e, i) => (
                <li key={i}>
                  {e.field}: {e.error}
                </li>
              ))}
            </ul>
          </div>
        )}
        {problem && (
          <div className={shared.errorBox} role="alert">
            {problem}
          </div>
        )}
        {note && !dirty && (
          <div className={shared.okBox} role="status">
            {note}
          </div>
        )}
        <div className={styles.layout}>
          <section className={shared.card} aria-label="Files" style={{ marginBottom: 0 }}>
            <h3 className={tags.heading}>FILES</h3>
            <ul className={styles.files}>
              {paths.map((p) => (
                <li key={p} className={styles.file}>
                  <button
                    type="button"
                    className={styles.fileButton}
                    aria-current={p === current ? 'true' : undefined}
                    onClick={() => setCurrent(p)}
                  >
                    {p}
                  </button>
                  {p !== SKILL_MD && (
                    <button
                      type="button"
                      className={`${shared.btn} ${shared.btnSmall} ${shared.btnGhost}`}
                      onClick={() => removeFile(p)}
                      aria-label={`Remove ${p}`}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className={styles.addRow}>
              <input
                className={shared.input}
                placeholder="reference/notes.md"
                value={newPath}
                onChange={(e) => setNewPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addFile()
                  }
                }}
                aria-label="New file path"
              />
              <button type="button" className={shared.btn} onClick={addFile} disabled={!newPath.trim()}>
                Add
              </button>
            </div>
          </section>
          <section className={shared.card} aria-label="Editor" style={{ marginBottom: 0 }}>
            <h3 className={tags.heading}>{current}</h3>
            <textarea
              className={styles.editor}
              value={files[current] ?? ''}
              onChange={(e) => setFiles({ ...files, [current]: e.target.value })}
              aria-label={`Content of ${current}`}
              spellCheck={false}
            />
            {current === SKILL_MD && (
              <p className={shared.help}>
                The lines between the two <code>---</code> give the skill its name (lowercase letters, digits and dashes)
                and the description a steward sees before it opens the skill. Changing the name renames the skill.
              </p>
            )}
          </section>
          <aside className={styles.side}>
            <section className={shared.card} aria-label="How it is used" style={{ marginBottom: 0 }}>
              <h3 className={tags.heading}>HOW IT IS USED</h3>
              <p className={shared.help} style={{ marginTop: 0 }}>
                A steward first sees only the name and the description. It opens SKILL.md and the other files when it decides
                it needs them.
              </p>
              <p className={shared.help}>
                Scripts run on the PC, through the steward’s PowerShell or shell tool. A steward without that tool can read a
                script but not run it. Nothing in a skill runs on the server.
              </p>
            </section>
            {name && (
              <section className={shared.card} aria-label="Used by" style={{ marginBottom: 0 }}>
                <h3 className={tags.heading}>USED BY</h3>
                <UsedBy ids={usedBy} stewards={all} />
                {usedBy.length > 0 && (
                  <p className={shared.help}>
                    Saving changes what {plural(usedBy.length, 'steward')} read. Any that was allowed to make changes then
                    only reports what it would do, until someone allows it again.
                  </p>
                )}
              </section>
            )}
            {name && (
              <section className={shared.card} aria-label="Delete" style={{ marginBottom: 0 }}>
                {confirmDelete ? (
                  <>
                    <p className={shared.help} style={{ marginTop: 0 }}>
                      Delete {name} for good?{' '}
                      {usedBy.length > 0 ? 'The stewards that list it keep running without it.' : ''}
                    </p>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={`${shared.btn} ${shared.btnDanger}`}
                        onClick={doDelete}
                        disabled={remove.isPending}
                      >
                        Delete
                      </button>
                      <button type="button" className={shared.btn} onClick={() => setConfirmDelete(false)}>
                        Keep it
                      </button>
                    </div>
                  </>
                ) : (
                  <button type="button" className={`${shared.btn} ${shared.btnGhost}`} onClick={() => setConfirmDelete(true)}>
                    Delete skill…
                  </button>
                )}
              </section>
            )}
          </aside>
        </div>
      </div>
    </Page>
  )
}

function ExistingSkill({ name }: { name: string }) {
  const skill = useSkill(name)
  if (skill.isLoading) {
    return (
      <Page>
        <Loading className={shared.loading}>Loading…</Loading>
      </Page>
    )
  }
  if (skill.isError || !skill.data) {
    const missing = skill.error instanceof ApiError && skill.error.status === 404
    return (
      <Page>
        <Link to="/stewards/skills" className={tags.back}>
          ← All skills
        </Link>
        <EmptyState
          title={missing ? 'Unknown skill' : 'Could not load the skill'}
          message={missing ? `There is no skill called ${name}.` : 'Something went wrong. Reload to try again.'}
        />
      </Page>
    )
  }
  // Keyed by name only: after a save the editor stays mounted (its note survives) and
  // `initial` becomes the saved content, so nothing reads as unsaved.
  return (
    <SkillEditor
      key={name}
      name={name}
      initial={skill.data.content}
      usedBy={skill.data.used_by}
    />
  )
}

/** `#/stewards/skills`, `#/stewards/skills/{name}` and `#/stewards/skills/new`. */
export default function SkillsView() {
  const { skill } = useParams<{ skill?: string }>()
  if (!skill) return <SkillsList />
  if (skill === NEW_SKILL) return <SkillEditor key={NEW_SKILL} name={null} initial={{ [SKILL_MD]: SKILL_TEMPLATE }} usedBy={[]} />
  return <ExistingSkill name={skill} />
}
