;; Plugin Synapse : supprime les en-têtes WebVTT, intervalles SRT/VTT, timestamps Whisper
;; (`[00:00:00.000 --> 00:00:04.200]`, `[00:01:23]`, `00:01:23 `) et hésitations orales isolées
;; (`euh`, `heu`, `hmm`, `mmm`, `uh`, `um`, `bah`), puis compacte espaces et ponctuation.
(module
  (memory (export "memory") 1)
  (global $heap (mut i32) (i32.const 1024))

  (func $alloc (export "sy_alloc") (param $n i32) (result i32)
    (local $p i32)
    (local.set $p (global.get $heap))
    (global.set $heap (i32.add (global.get $heap) (local.get $n)))
    (block $ok
      (loop $grow
        (br_if $ok (i32.le_u (global.get $heap) (i32.mul (memory.size) (i32.const 65536))))
        (if (i32.eq (memory.grow (i32.const 1)) (i32.const -1))
          (then (unreachable)))
        (br $grow)))
    (local.get $p))

  (func $is_hspace (param $c i32) (result i32)
    (i32.or (i32.eq (local.get $c) (i32.const 32)) (i32.eq (local.get $c) (i32.const 9))))

  (func $is_digit (param $c i32) (result i32)
    (i32.and (i32.ge_u (local.get $c) (i32.const 48)) (i32.le_u (local.get $c) (i32.const 57))))

  (func $to_lower (param $c i32) (result i32)
    (if (i32.and (i32.ge_u (local.get $c) (i32.const 65)) (i32.le_u (local.get $c) (i32.const 90)))
      (then (return (i32.add (local.get $c) (i32.const 32)))))
    (local.get $c))

  ;; Caractère appartenant à un mot (ASCII alphanumérique, apostrophe, tiret, underscore ou UTF-8 >= 0x80).
  (func $is_word_char (param $c i32) (result i32)
    (if (i32.ge_u (local.get $c) (i32.const 0x80)) (then (return (i32.const 1))))
    (if (i32.or (call $is_digit (local.get $c))
          (i32.or (i32.and (i32.ge_u (local.get $c) (i32.const 65)) (i32.le_u (local.get $c) (i32.const 90)))
                  (i32.and (i32.ge_u (local.get $c) (i32.const 97)) (i32.le_u (local.get $c) (i32.const 122)))))
      (then (return (i32.const 1))))
    (i32.or (i32.eq (local.get $c) (i32.const 95)) (i32.eq (local.get $c) (i32.const 45))))

  ;; Retourne 1 si [ls, le) contient "-->".
  (func $has_arrow (param $ls i32) (param $le i32) (result i32)
    (local $i i32)
    (if (i32.lt_u (i32.sub (local.get $le) (local.get $ls)) (i32.const 3)) (then (return (i32.const 0))))
    (local.set $i (local.get $ls))
    (block $done
      (loop $lp
        (br_if $done (i32.gt_u (i32.add (local.get $i) (i32.const 3)) (local.get $le)))
        (if (i32.and
              (i32.eq (i32.load8_u (local.get $i)) (i32.const 45))
              (i32.and
                (i32.eq (i32.load8_u (i32.add (local.get $i) (i32.const 1))) (i32.const 45))
                (i32.eq (i32.load8_u (i32.add (local.get $i) (i32.const 2))) (i32.const 62))))
          (then (return (i32.const 1))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)))
    (i32.const 0))

  ;; Vérifie si la ligne [ls, le) est entièrement composée de chiffres ASCII.
  (func $is_all_digits (param $ls i32) (param $le i32) (result i32)
    (local $any i32)
    (block $t1
      (loop $l1
        (br_if $t1 (i32.ge_u (local.get $ls) (local.get $le)))
        (br_if $t1 (i32.eqz (call $is_hspace (i32.load8_u (local.get $ls)))))
        (local.set $ls (i32.add (local.get $ls) (i32.const 1)))
        (br $l1)))
    (block $t2
      (loop $l2
        (br_if $t2 (i32.le_u (local.get $le) (local.get $ls)))
        (br_if $t2 (i32.eqz (call $is_hspace (i32.load8_u (i32.sub (local.get $le) (i32.const 1))))))
        (local.set $le (i32.sub (local.get $le) (i32.const 1)))
        (br $l2)))
    (if (i32.ge_u (local.get $ls) (local.get $le)) (then (return (i32.const 0))))
    (local.set $any (i32.const 1))
    (block $done
      (loop $lp
        (br_if $done (i32.ge_u (local.get $ls) (local.get $le)))
        (if (i32.eqz (call $is_digit (i32.load8_u (local.get $ls)))) (then (return (i32.const 0))))
        (local.set $ls (i32.add (local.get $ls) (i32.const 1)))
        (br $lp)))
    (local.get $any))

  ;; Retourne 1 si la ligne est WEBVTT (exacte ou préfixe suivi d'espace).
  (func $is_webvtt (param $ls i32) (param $le i32) (result i32)
    (local $len i32)
    (block $t
      (loop $l
        (br_if $t (i32.ge_u (local.get $ls) (local.get $le)))
        (br_if $t (i32.eqz (call $is_hspace (i32.load8_u (local.get $ls)))))
        (local.set $ls (i32.add (local.get $ls) (i32.const 1)))
        (br $l)))
    (local.set $len (i32.sub (local.get $le) (local.get $ls)))
    (if (i32.lt_u (local.get $len) (i32.const 6)) (then (return (i32.const 0))))
    (if (i32.eqz
          (i32.and
            (i32.and (i32.eq (i32.load8_u (local.get $ls)) (i32.const 87))
                     (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 1))) (i32.const 69)))
            (i32.and
              (i32.and (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 2))) (i32.const 66))
                       (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 3))) (i32.const 86)))
              (i32.and (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 4))) (i32.const 84))
                       (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 5))) (i32.const 84))))))
      (then (return (i32.const 0))))
    (if (i32.eq (local.get $len) (i32.const 6)) (then (return (i32.const 1))))
    (call $is_hspace (i32.load8_u (i32.add (local.get $ls) (i32.const 6)))))

  ;; Si [p, le) commence par `[...]` ou `(...)` qui est un timestamp valide (chiffres/:/./,/->/espaces et >= 1 ':'),
  ;; renvoie l'offset juste après le fermant ; sinon renvoie 0.
  (func $match_bracket_ts (param $p i32) (param $le i32) (result i32)
    (local $open i32) (local $close i32) (local $i i32) (local $c i32) (local $has_colon i32)
    (if (i32.ge_u (local.get $p) (local.get $le)) (then (return (i32.const 0))))
    (local.set $open (i32.load8_u (local.get $p)))
    (if (i32.eq (local.get $open) (i32.const 91))
      (then (local.set $close (i32.const 93)))
      (else
        (if (i32.eq (local.get $open) (i32.const 40))
          (then (local.set $close (i32.const 41)))
          (else (return (i32.const 0))))))
    (local.set $i (i32.add (local.get $p) (i32.const 1)))
    (block $done
      (loop $lp
        (br_if $done (i32.ge_u (local.get $i) (local.get $le)))
        (br_if $done (i32.gt_u (i32.sub (local.get $i) (local.get $p)) (i32.const 64)))
        (local.set $c (i32.load8_u (local.get $i)))
        (if (i32.eq (local.get $c) (local.get $close))
          (then
            (if (local.get $has_colon)
              (then (return (i32.add (local.get $i) (i32.const 1))))
              (else (return (i32.const 0))))))
        (if (i32.eq (local.get $c) (i32.const 58))
          (then (local.set $has_colon (i32.const 1))))
        (if (i32.eqz (i32.or (call $is_digit (local.get $c))
              (i32.or (i32.eq (local.get $c) (i32.const 58))
                (i32.or (i32.eq (local.get $c) (i32.const 46))
                  (i32.or (i32.eq (local.get $c) (i32.const 44))
                    (i32.or (i32.eq (local.get $c) (i32.const 45))
                      (i32.or (i32.eq (local.get $c) (i32.const 62))
                        (call $is_hspace (local.get $c)))))))))
          (then (return (i32.const 0))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)))
    (i32.const 0))

  ;; Si [p, le) commence par un timestamp nu `MM:SS` ou `HH:MM:SS(.mmm)?` suivi d'espace/tiret/fin, renvoie l'offset après.
  (func $match_bare_ts (param $p i32) (param $le i32) (result i32)
    (local $i i32) (local $d i32) (local $c i32)
    (local.set $i (local.get $p))
    ;; 1 ou 2 chiffres
    (block $d1_done
      (loop $d1
        (br_if $d1_done (i32.ge_u (local.get $i) (local.get $le)))
        (br_if $d1_done (i32.ge_u (local.get $d) (i32.const 2)))
        (br_if $d1_done (i32.eqz (call $is_digit (i32.load8_u (local.get $i)))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (local.set $d (i32.add (local.get $d) (i32.const 1)))
        (br $d1)))
    (if (i32.eqz (local.get $d)) (then (return (i32.const 0))))
    (if (i32.or (i32.ge_u (i32.add (local.get $i) (i32.const 3)) (local.get $le))
          (i32.ne (i32.load8_u (local.get $i)) (i32.const 58)))
      (then (return (i32.const 0))))
    (if (i32.eqz (i32.and (call $is_digit (i32.load8_u (i32.add (local.get $i) (i32.const 1))))
                          (call $is_digit (i32.load8_u (i32.add (local.get $i) (i32.const 2))))))
      (then (return (i32.const 0))))
    (local.set $i (i32.add (local.get $i) (i32.const 3)))
    ;; `:SS` optionnel
    (if (i32.and (i32.le_u (i32.add (local.get $i) (i32.const 3)) (local.get $le))
          (i32.eq (i32.load8_u (local.get $i)) (i32.const 58)))
      (then
        (if (i32.and (call $is_digit (i32.load8_u (i32.add (local.get $i) (i32.const 1))))
                     (call $is_digit (i32.load8_u (i32.add (local.get $i) (i32.const 2)))))
          (then (local.set $i (i32.add (local.get $i) (i32.const 3))))
          (else (return (i32.const 0))))))
    ;; `.mmm` ou `,mmm` optionnel
    (if (i32.and (i32.lt_u (local.get $i) (local.get $le))
          (i32.or (i32.eq (i32.load8_u (local.get $i)) (i32.const 46))
                  (i32.eq (i32.load8_u (local.get $i)) (i32.const 44))))
      (then
        (if (i32.and (i32.lt_u (i32.add (local.get $i) (i32.const 1)) (local.get $le))
              (call $is_digit (i32.load8_u (i32.add (local.get $i) (i32.const 1)))))
          (then
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (block $ms_done
              (loop $ms
                (br_if $ms_done (i32.ge_u (local.get $i) (local.get $le)))
                (br_if $ms_done (i32.eqz (call $is_digit (i32.load8_u (local.get $i)))))
                (local.set $i (i32.add (local.get $i) (i32.const 1)))
                (br $ms)))))))
    (if (i32.lt_u (local.get $i) (local.get $le))
      (then
        (local.set $c (i32.load8_u (local.get $i)))
        (if (i32.eqz (i32.or (call $is_hspace (local.get $c)) (i32.eq (local.get $c) (i32.const 45))))
          (then (return (i32.const 0))))))
    (block $skip_trail
      (loop $st
        (br_if $skip_trail (i32.ge_u (local.get $i) (local.get $le)))
        (local.set $c (i32.load8_u (local.get $i)))
        (br_if $skip_trail (i32.eqz (i32.or (call $is_hspace (local.get $c)) (i32.eq (local.get $c) (i32.const 45)))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $st)))
    (local.get $i))

  ;; Si [ws, we) (mot en minuscules) est une hésitation orale (`euh+`, `heu+`, `hm+`, `mm+`, `uh+`, `um+`, `bah+`), renvoie 1.
  (func $is_filler_word (param $ws i32) (param $we i32) (result i32)
    (local $l i32) (local $c0 i32) (local $c1 i32) (local $c2 i32) (local $i i32)
    (local.set $l (i32.sub (local.get $we) (local.get $ws)))
    (if (i32.lt_u (local.get $l) (i32.const 2)) (then (return (i32.const 0))))
    (local.set $c0 (call $to_lower (i32.load8_u (local.get $ws))))
    (local.set $c1 (call $to_lower (i32.load8_u (i32.add (local.get $ws) (i32.const 1)))))

    ;; `hm+` -> h(104), m(109)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 104)) (i32.eq (local.get $c1) (i32.const 109)))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 2)))
        (block $hm_ok
          (loop $hm_l
            (br_if $hm_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 109)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $hm_l)))
        (return (i32.const 1))))

    ;; `mm+` -> m(109), m(109)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 109)) (i32.eq (local.get $c1) (i32.const 109)))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 2)))
        (block $mm_ok
          (loop $mm_l
            (br_if $mm_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 109)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $mm_l)))
        (return (i32.const 1))))

    ;; `uh+` -> u(117), h(104)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 117)) (i32.eq (local.get $c1) (i32.const 104)))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 2)))
        (block $uh_ok
          (loop $uh_l
            (br_if $uh_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 104)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $uh_l)))
        (return (i32.const 1))))

    ;; `um+` -> u(117), m(109)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 117)) (i32.eq (local.get $c1) (i32.const 109)))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 2)))
        (block $um_ok
          (loop $um_l
            (br_if $um_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 109)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $um_l)))
        (return (i32.const 1))))

    (if (i32.lt_u (local.get $l) (i32.const 3)) (then (return (i32.const 0))))
    (local.set $c2 (call $to_lower (i32.load8_u (i32.add (local.get $ws) (i32.const 2)))))

    ;; `euh+` -> e(101), u(117), h(104)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 101))
          (i32.and (i32.eq (local.get $c1) (i32.const 117)) (i32.eq (local.get $c2) (i32.const 104))))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 3)))
        (block $euh_ok
          (loop $euh_l
            (br_if $euh_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 104)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $euh_l)))
        (return (i32.const 1))))

    ;; `heu+` -> h(104), e(101), u(117)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 104))
          (i32.and (i32.eq (local.get $c1) (i32.const 101)) (i32.eq (local.get $c2) (i32.const 117))))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 3)))
        (block $heu_ok
          (loop $heu_l
            (br_if $heu_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 117)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $heu_l)))
        (return (i32.const 1))))

    ;; `bah+` -> b(98), a(97), h(104)+
    (if (i32.and (i32.eq (local.get $c0) (i32.const 98))
          (i32.and (i32.eq (local.get $c1) (i32.const 97)) (i32.eq (local.get $c2) (i32.const 104))))
      (then
        (local.set $i (i32.add (local.get $ws) (i32.const 3)))
        (block $bah_ok
          (loop $bah_l
            (br_if $bah_ok (i32.ge_u (local.get $i) (local.get $we)))
            (if (i32.ne (call $to_lower (i32.load8_u (local.get $i))) (i32.const 104)) (then (return (i32.const 0))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $bah_l)))
        (return (i32.const 1))))

    (i32.const 0))

  ;; Nettoie une ligne brute [ls, le) vers [dst, dst+ret).
  (func $clean_line (param $ls i32) (param $le i32) (param $dst i32) (result i32)
    (local $p i32) (local $o i32) (local $c i32) (local $m i32) (local $we i32)
    (local $at_line_start i32) (local $prev i32)

    (local.set $p (local.get $ls))
    (local.set $at_line_start (i32.const 1))

    (block $done
      (loop $lp
        (br_if $done (i32.ge_u (local.get $p) (local.get $le)))
        (local.set $c (i32.load8_u (local.get $p)))

        ;; Timestamps entre `[...]` ou `(...)`
        (if (i32.or (i32.eq (local.get $c) (i32.const 91)) (i32.eq (local.get $c) (i32.const 40)))
          (then
            (local.set $m (call $match_bracket_ts (local.get $p) (local.get $le)))
            (if (local.get $m)
              (then
                (local.set $p (local.get $m))
                (br $lp)))))

        ;; Espaces horizontaux en tête / multiples
        (if (call $is_hspace (local.get $c))
          (then
            (if (i32.gt_u (local.get $o) (i32.const 0))
              (then
                (if (i32.ne (i32.load8_u (i32.add (local.get $dst) (i32.sub (local.get $o) (i32.const 1)))) (i32.const 32))
                  (then
                    (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 32))
                    (local.set $o (i32.add (local.get $o) (i32.const 1)))))))
            (local.set $p (i32.add (local.get $p) (i32.const 1)))
            (br $lp)))

        ;; En début de contenu de ligne : timestamp nu éventuel (`00:01:23 `)
        (if (local.get $at_line_start)
          (then
            (local.set $m (call $match_bare_ts (local.get $p) (local.get $le)))
            (if (local.get $m)
              (then
                (local.set $p (local.get $m))
                (br $lp)))
            (local.set $at_line_start (i32.const 0))))

        ;; Mot entier : tester hésitation orale
        (if (i32.and
              (call $is_word_char (local.get $c))
              (i32.or (i32.eq (local.get $p) (local.get $ls))
                      (i32.eqz (call $is_word_char (i32.load8_u (i32.sub (local.get $p) (i32.const 1)))))))
          (then
            (local.set $we (local.get $p))
            (block $w_end
              (loop $wl
                (br_if $w_end (i32.ge_u (local.get $we) (local.get $le)))
                (br_if $w_end (i32.eqz (call $is_word_char (i32.load8_u (local.get $we)))))
                (local.set $we (i32.add (local.get $we) (i32.const 1)))
                (br $wl)))
            (if (call $is_filler_word (local.get $p) (local.get $we))
              (then
                (local.set $p (local.get $we))
                ;; Supprime une virgule ou des points de suspension collés juste après l'hésitation
                (if (i32.and (i32.lt_u (local.get $p) (local.get $le)) (i32.eq (i32.load8_u (local.get $p)) (i32.const 44)))
                  (then (local.set $p (i32.add (local.get $p) (i32.const 1))))
                  (else
                    (if (i32.and (i32.le_u (i32.add (local.get $p) (i32.const 2)) (local.get $le))
                          (i32.and (i32.eq (i32.load8_u (local.get $p)) (i32.const 46))
                                   (i32.eq (i32.load8_u (i32.add (local.get $p) (i32.const 1))) (i32.const 46))))
                      (then
                        (block $dots
                          (loop $dl
                            (br_if $dots (i32.ge_u (local.get $p) (local.get $le)))
                            (br_if $dots (i32.ne (i32.load8_u (local.get $p)) (i32.const 46)))
                            (local.set $p (i32.add (local.get $p) (i32.const 1)))
                            (br $dl)))))))
                (br $lp)))))

        ;; Ponctuation basse (`, . ; : ! ?`) : retirer un espace juste avant, fusionner doublon `,` / `,.`
        (if (i32.or (i32.eq (local.get $c) (i32.const 44))
              (i32.or (i32.eq (local.get $c) (i32.const 46))
                (i32.or (i32.eq (local.get $c) (i32.const 59))
                  (i32.or (i32.eq (local.get $c) (i32.const 58))
                    (i32.or (i32.eq (local.get $c) (i32.const 33))
                      (i32.eq (local.get $c) (i32.const 63)))))))
          (then
            (if (i32.and (i32.gt_u (local.get $o) (i32.const 0))
                  (i32.eq (i32.load8_u (i32.add (local.get $dst) (i32.sub (local.get $o) (i32.const 1)))) (i32.const 32)))
              (then (local.set $o (i32.sub (local.get $o) (i32.const 1)))))
            (if (i32.gt_u (local.get $o) (i32.const 0))
              (then
                (local.set $prev (i32.load8_u (i32.add (local.get $dst) (i32.sub (local.get $o) (i32.const 1)))))
                ;; Retire une virgule orpheline qui précédait immédiatement une hésitation suivie d'une ponctuation forte
                (if (i32.and (i32.eq (local.get $prev) (i32.const 44))
                      (i32.or (i32.eq (local.get $c) (i32.const 44))
                        (i32.or (i32.eq (local.get $c) (i32.const 46))
                          (i32.or (i32.eq (local.get $c) (i32.const 59))
                            (i32.or (i32.eq (local.get $c) (i32.const 58))
                              (i32.or (i32.eq (local.get $c) (i32.const 33))
                                (i32.eq (local.get $c) (i32.const 63))))))))
                  (then (local.set $o (i32.sub (local.get $o) (i32.const 1)))))))
            ;; Ignore une virgule / point-virgule isolé en tout début de ligne
            (if (i32.and (i32.eqz (local.get $o))
                  (i32.or (i32.eq (local.get $c) (i32.const 44)) (i32.eq (local.get $c) (i32.const 59))))
              (then
                (local.set $p (i32.add (local.get $p) (i32.const 1)))
                (br $lp)))
            (i32.store8 (i32.add (local.get $dst) (local.get $o)) (local.get $c))
            (local.set $o (i32.add (local.get $o) (i32.const 1)))
            (local.set $p (i32.add (local.get $p) (i32.const 1)))
            (br $lp)))

        ;; Copie octet normal
        (i32.store8 (i32.add (local.get $dst) (local.get $o)) (local.get $c))
        (local.set $o (i32.add (local.get $o) (i32.const 1)))
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (br $lp)))

    ;; Trim espace final éventuel
    (if (i32.and (i32.gt_u (local.get $o) (i32.const 0))
          (i32.eq (i32.load8_u (i32.add (local.get $dst) (i32.sub (local.get $o) (i32.const 1)))) (i32.const 32)))
      (then (local.set $o (i32.sub (local.get $o) (i32.const 1)))))
    (local.get $o))

  (func (export "sy_process") (param $ptr i32) (param $len i32) (result i64)
    (local $end i32) (local $cur i32) (local $le i32) (local $next i32) (local $b i32)
    (local $next_le i32) (local $had_trailing_nl i32) (local $raw_blank i32)
    (local $line_buf i32) (local $clen i32) (local $out i32) (local $o i32)
    (local $pending_blank i32) (local $wrote_line i32) (local $i i32)

    (if (i32.eqz (local.get $len))
      (then (return (i64.or (i64.shl (i64.extend_i32_u (local.get $ptr)) (i64.const 32)) (i64.const 0)))))

    (local.set $end (i32.add (local.get $ptr) (local.get $len)))
    (local.set $had_trailing_nl (i32.eq (i32.load8_u (i32.sub (local.get $end) (i32.const 1))) (i32.const 10)))

    (local.set $line_buf (call $alloc (i32.add (local.get $len) (i32.const 64))))
    (local.set $out (call $alloc (i32.add (local.get $len) (i32.const 64))))
    (local.set $cur (local.get $ptr))

    (block $done
      (loop $lines
        (br_if $done (i32.ge_u (local.get $cur) (local.get $end)))
        (local.set $le (local.get $cur))
        (block $eol
          (loop $el
            (br_if $eol (i32.ge_u (local.get $le) (local.get $end)))
            (local.set $b (i32.load8_u (local.get $le)))
            (br_if $eol (i32.or (i32.eq (local.get $b) (i32.const 10)) (i32.eq (local.get $b) (i32.const 13))))
            (local.set $le (i32.add (local.get $le) (i32.const 1)))
            (br $el)))
        (local.set $next (local.get $le))
        (if (i32.and (i32.lt_u (local.get $next) (local.get $end)) (i32.eq (i32.load8_u (local.get $next)) (i32.const 13)))
          (then (local.set $next (i32.add (local.get $next) (i32.const 1)))))
        (if (i32.and (i32.lt_u (local.get $next) (local.get $end)) (i32.eq (i32.load8_u (local.get $next)) (i32.const 10)))
          (then (local.set $next (i32.add (local.get $next) (i32.const 1)))))

        ;; Vérifie si ligne brute est vide (espaces uniquement)
        (local.set $raw_blank (i32.const 1))
        (local.set $i (local.get $cur))
        (block $rb
          (loop $rbl
            (br_if $rb (i32.ge_u (local.get $i) (local.get $le)))
            (if (i32.eqz (call $is_hspace (i32.load8_u (local.get $i))))
              (then (local.set $raw_blank (i32.const 0)) (br $rb)))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $rbl)))

        (if (local.get $raw_blank)
          (then
            (if (local.get $wrote_line)
              (then (local.set $pending_blank (i32.const 1)))))
          (else
            ;; En-tête WEBVTT ?
            (if (call $is_webvtt (local.get $cur) (local.get $le))
              (then
                (local.set $cur (local.get $next))
                (br $lines)))
            ;; Ligne d'intervalle SRT/VTT (`HH:MM:... --> ...`) ?
            (if (call $has_arrow (local.get $cur) (local.get $le))
              (then
                ;; Uniquement si pas encadré comme `[00:00 --> 00:04] Texte` qui contient du texte après `]`
                (local.set $b (i32.load8_u (local.get $cur)))
                (if (call $is_digit (local.get $b))
                  (then
                    (local.set $cur (local.get $next))
                    (br $lines)))))
            ;; Numéro de cue SRT suivi d'une ligne avec `-->` ?
            (if (i32.and (i32.lt_u (local.get $next) (local.get $end))
                  (call $is_all_digits (local.get $cur) (local.get $le)))
              (then
                (local.set $next_le (local.get $next))
                (block $neol
                  (loop $nel
                    (br_if $neol (i32.ge_u (local.get $next_le) (local.get $end)))
                    (local.set $b (i32.load8_u (local.get $next_le)))
                    (br_if $neol (i32.or (i32.eq (local.get $b) (i32.const 10)) (i32.eq (local.get $b) (i32.const 13))))
                    (local.set $next_le (i32.add (local.get $next_le) (i32.const 1)))
                    (br $nel)))
                (if (call $has_arrow (local.get $next) (local.get $next_le))
                  (then
                    (local.set $cur (local.get $next))
                    (br $lines)))))

            ;; Nettoyage du contenu de la ligne
            (local.set $clen (call $clean_line (local.get $cur) (local.get $le) (local.get $line_buf)))
            (if (i32.gt_u (local.get $clen) (i32.const 0))
              (then
                (if (local.get $wrote_line)
                  (then
                    (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.const 10))
                    (local.set $o (i32.add (local.get $o) (i32.const 1)))
                    (if (local.get $pending_blank)
                      (then
                        (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.const 10))
                        (local.set $o (i32.add (local.get $o) (i32.const 1)))))))
                (local.set $pending_blank (i32.const 0))
                (local.set $wrote_line (i32.const 1))
                (local.set $i (i32.const 0))
                (block $cp_done
                  (loop $cpl
                    (br_if $cp_done (i32.ge_u (local.get $i) (local.get $clen)))
                    (i32.store8 (i32.add (local.get $out) (local.get $o))
                      (i32.load8_u (i32.add (local.get $line_buf) (local.get $i))))
                    (local.set $o (i32.add (local.get $o) (i32.const 1)))
                    (local.set $i (i32.add (local.get $i) (i32.const 1)))
                    (br $cpl)))))))

        (local.set $cur (local.get $next))
        (br $lines)))

    (if (i32.and (local.get $wrote_line) (local.get $had_trailing_nl))
      (then
        (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.const 10))
        (local.set $o (i32.add (local.get $o) (i32.const 1)))))

    (i64.or (i64.shl (i64.extend_i32_u (local.get $out)) (i64.const 32)) (i64.extend_i32_u (local.get $o)))))
