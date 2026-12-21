// Only the flags used by the data set are bundled (keeps the CSS payload small).
import f_cn from 'flag-icons/flags/4x3/cn.svg'
import f_gb_eng from 'flag-icons/flags/4x3/gb-eng.svg'
import f_gb_sct from 'flag-icons/flags/4x3/gb-sct.svg'
import f_gb_wls from 'flag-icons/flags/4x3/gb-wls.svg'
import f_gb_nir from 'flag-icons/flags/4x3/gb-nir.svg'
import f_au from 'flag-icons/flags/4x3/au.svg'
import f_th from 'flag-icons/flags/4x3/th.svg'
import f_ir from 'flag-icons/flags/4x3/ir.svg'
import f_ie from 'flag-icons/flags/4x3/ie.svg'
import f_be from 'flag-icons/flags/4x3/be.svg'
import f_hk from 'flag-icons/flags/4x3/hk.svg'
import f_in from 'flag-icons/flags/4x3/in.svg'
import f_ua from 'flag-icons/flags/4x3/ua.svg'
import f_pl from 'flag-icons/flags/4x3/pl.svg'
import f_lv from 'flag-icons/flags/4x3/lv.svg'
import f_at from 'flag-icons/flags/4x3/at.svg'
import f_ch from 'flag-icons/flags/4x3/ch.svg'
import f_ca from 'flag-icons/flags/4x3/ca.svg'
import f_eg from 'flag-icons/flags/4x3/eg.svg'
import f_br from 'flag-icons/flags/4x3/br.svg'
import f_fr from 'flag-icons/flags/4x3/fr.svg'
import f_jm from 'flag-icons/flags/4x3/jm.svg'
import f_md from 'flag-icons/flags/4x3/md.svg'
import f_mt from 'flag-icons/flags/4x3/mt.svg'
import f_de from 'flag-icons/flags/4x3/de.svg'
import f_cy from 'flag-icons/flags/4x3/cy.svg'
import f_il from 'flag-icons/flags/4x3/il.svg'
import f_pk from 'flag-icons/flags/4x3/pk.svg'
import f_my from 'flag-icons/flags/4x3/my.svg'
import f_sg from 'flag-icons/flags/4x3/sg.svg'
import f_us from 'flag-icons/flags/4x3/us.svg'

export const FLAGS: Record<string, string> = {
  'cn': f_cn,
  'gb-eng': f_gb_eng,
  'gb-sct': f_gb_sct,
  'gb-wls': f_gb_wls,
  'gb-nir': f_gb_nir,
  'au': f_au,
  'th': f_th,
  'ir': f_ir,
  'ie': f_ie,
  'be': f_be,
  'hk': f_hk,
  'in': f_in,
  'ua': f_ua,
  'pl': f_pl,
  'lv': f_lv,
  'at': f_at,
  'ch': f_ch,
  'ca': f_ca,
  'eg': f_eg,
  'br': f_br,
  'fr': f_fr,
  'jm': f_jm,
  'md': f_md,
  'mt': f_mt,
  'de': f_de,
  'cy': f_cy,
  'il': f_il,
  'pk': f_pk,
  'my': f_my,
  'sg': f_sg,
  'us': f_us,
}

export function flagUrl(code: string): string | undefined {
  return FLAGS[code]
}
