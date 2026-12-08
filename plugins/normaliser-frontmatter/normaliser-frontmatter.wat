;; Plugin Synapse : normalise les tags du frontmatter YAML (minuscules, sans accents ni espaces),
;; les trie par ordre lexicographique et supprime les doublons. Laisse le corps intact.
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

  ;; Retourne la longueur UTF-8 d'un octet initial (1..4).
  (func $utf8_step (param $b i32) (result i32)
    (if (i32.lt_u (local.get $b) (i32.const 0x80)) (then (return (i32.const 1))))
    (if (i32.lt_u (local.get $b) (i32.const 0xE0)) (then (return (i32.const 2))))
    (if (i32.lt_u (local.get $b) (i32.const 0xF0)) (then (return (i32.const 3))))
    (i32.const 4))

  ;; Compare deux tranches mémoire [p1, p1+l1) et [p2, p2+l2) -> -1, 0, 1.
  (func $cmp_slice (param $p1 i32) (param $l1 i32) (param $p2 i32) (param $l2 i32) (result i32)
    (local $i i32) (local $min i32) (local $a i32) (local $b i32)
    (local.set $min (select (local.get $l1) (local.get $l2) (i32.lt_u (local.get $l1) (local.get $l2))))
    (block $done
      (loop $loop
        (br_if $done (i32.ge_u (local.get $i) (local.get $min)))
        (local.set $a (i32.load8_u (i32.add (local.get $p1) (local.get $i))))
        (local.set $b (i32.load8_u (i32.add (local.get $p2) (local.get $i))))
        (if (i32.lt_u (local.get $a) (local.get $b)) (then (return (i32.const -1))))
        (if (i32.gt_u (local.get $a) (local.get $b)) (then (return (i32.const 1))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $loop)))
    (if (i32.lt_u (local.get $l1) (local.get $l2)) (then (return (i32.const -1))))
    (if (i32.gt_u (local.get $l1) (local.get $l2)) (then (return (i32.const 1))))
    (i32.const 0))

  ;; Vérifie si la ligne [ls, le) est exactement "---" (avec espaces de fin éventuels).
  (func $is_fence (param $ls i32) (param $le i32) (result i32)
    (local $i i32)
    (block $trim
      (loop $t
        (br_if $trim (i32.le_u (local.get $le) (local.get $ls)))
        (br_if $trim (i32.eqz (call $is_hspace (i32.load8_u (i32.sub (local.get $le) (i32.const 1))))))
        (local.set $le (i32.sub (local.get $le) (i32.const 1)))
        (br $t)))
    (if (i32.ne (i32.sub (local.get $le) (local.get $ls)) (i32.const 3))
      (then (return (i32.const 0))))
    (local.set $i (local.get $ls))
    (i32.and
      (i32.eq (i32.load8_u (local.get $i)) (i32.const 45))
      (i32.and
        (i32.eq (i32.load8_u (i32.add (local.get $i) (i32.const 1))) (i32.const 45))
        (i32.eq (i32.load8_u (i32.add (local.get $i) (i32.const 2))) (i32.const 45)))))

  ;; Retourne 1 si la ligne [ls, le) commence exactement par "tags:".
  (func $is_tags_key (param $ls i32) (param $le i32) (result i32)
    (if (i32.lt_u (i32.sub (local.get $le) (local.get $ls)) (i32.const 5))
      (then (return (i32.const 0))))
    (i32.and
      (i32.and
        (i32.eq (i32.load8_u (local.get $ls)) (i32.const 116))                       ;; 't'
        (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 1))) (i32.const 97))) ;; 'a'
      (i32.and
        (i32.and
          (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 2))) (i32.const 103)) ;; 'g'
          (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 3))) (i32.const 115))) ;; 's'
        (i32.eq (i32.load8_u (i32.add (local.get $ls) (i32.const 4))) (i32.const 58)))))   ;; ':'

  ;; Normalise un tag brut [ts, te) vers [dst, dst+ret). Retire bordures, accents, casse, espaces.
  (func $normalize_tag (param $ts i32) (param $te i32) (param $dst i32) (result i32)
    (local $o i32) (local $last_dash i32) (local $b i32) (local $b2 i32) (local $step i32)
    (local $changed i32)
    ;; Trim gauche et droite : espaces, tabs, guillemets (' / "), et '#'.
    (block $tloop
      (loop $t
        (local.set $changed (i32.const 0))
        (block $tl
          (loop $l
            (br_if $tl (i32.ge_u (local.get $ts) (local.get $te)))
            (local.set $b (i32.load8_u (local.get $ts)))
            (if (i32.or (call $is_hspace (local.get $b))
                  (i32.or (i32.eq (local.get $b) (i32.const 34))
                    (i32.or (i32.eq (local.get $b) (i32.const 39))
                      (i32.eq (local.get $b) (i32.const 35)))))
              (then
                (local.set $ts (i32.add (local.get $ts) (i32.const 1)))
                (local.set $changed (i32.const 1))
                (br $l)))))
        (block $tr
          (loop $r
            (br_if $tr (i32.le_u (local.get $te) (local.get $ts)))
            (local.set $b (i32.load8_u (i32.sub (local.get $te) (i32.const 1))))
            (if (i32.or (call $is_hspace (local.get $b))
                  (i32.or (i32.eq (local.get $b) (i32.const 34))
                    (i32.eq (local.get $b) (i32.const 39))))
              (then
                (local.set $te (i32.sub (local.get $te) (i32.const 1)))
                (local.set $changed (i32.const 1))
                (br $r)))))
        (br_if $t (local.get $changed))))

    (local.set $last_dash (i32.const 1))
    (block $done
      (loop $next
        (br_if $done (i32.ge_u (local.get $ts) (local.get $te)))
        (local.set $b (i32.load8_u (local.get $ts)))
        (local.set $step (i32.const 1))

        ;; ASCII majuscules A-Z -> a-z
        (if (i32.and (i32.ge_u (local.get $b) (i32.const 65)) (i32.le_u (local.get $b) (i32.const 90)))
          (then
            (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.add (local.get $b) (i32.const 32)))
            (local.set $o (i32.add (local.get $o) (i32.const 1)))
            (local.set $last_dash (i32.const 0)))
          (else
            ;; ASCII a-z ou 0-9
            (if (i32.or
                  (i32.and (i32.ge_u (local.get $b) (i32.const 97)) (i32.le_u (local.get $b) (i32.const 122)))
                  (i32.and (i32.ge_u (local.get $b) (i32.const 48)) (i32.le_u (local.get $b) (i32.const 57))))
              (then
                (i32.store8 (i32.add (local.get $dst) (local.get $o)) (local.get $b))
                (local.set $o (i32.add (local.get $o) (i32.const 1)))
                (local.set $last_dash (i32.const 0)))
              (else
                ;; Séparateurs -> '-'
                (if (i32.or (call $is_hspace (local.get $b))
                      (i32.or (i32.eq (local.get $b) (i32.const 45))
                        (i32.or (i32.eq (local.get $b) (i32.const 95))
                          (i32.or (i32.eq (local.get $b) (i32.const 47))
                            (i32.or (i32.eq (local.get $b) (i32.const 39))
                              (i32.eq (local.get $b) (i32.const 46)))))))
                  (then
                    (if (i32.eqz (local.get $last_dash))
                      (then
                        (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 45))
                        (local.set $o (i32.add (local.get $o) (i32.const 1)))
                        (local.set $last_dash (i32.const 1)))))
                  (else
                    ;; UTF-8 Latin-1 (préfixe 0xC3)
                    (if (i32.and (i32.eq (local.get $b) (i32.const 0xC3))
                          (i32.lt_u (i32.add (local.get $ts) (i32.const 1)) (local.get $te)))
                      (then
                        (local.set $step (i32.const 2))
                        (local.set $b2 (i32.load8_u (i32.add (local.get $ts) (i32.const 1))))
                        (if (i32.or (i32.and (i32.ge_u (local.get $b2) (i32.const 0x80)) (i32.le_u (local.get $b2) (i32.const 0x85)))
                              (i32.and (i32.ge_u (local.get $b2) (i32.const 0xA0)) (i32.le_u (local.get $b2) (i32.const 0xA5))))
                          (then
                            (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 97))
                            (local.set $o (i32.add (local.get $o) (i32.const 1)))
                            (local.set $last_dash (i32.const 0)))
                          (else (if (i32.or (i32.eq (local.get $b2) (i32.const 0x87)) (i32.eq (local.get $b2) (i32.const 0xA7)))
                            (then
                              (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 99))
                              (local.set $o (i32.add (local.get $o) (i32.const 1)))
                              (local.set $last_dash (i32.const 0)))
                            (else (if (i32.or (i32.and (i32.ge_u (local.get $b2) (i32.const 0x88)) (i32.le_u (local.get $b2) (i32.const 0x8B)))
                                        (i32.and (i32.ge_u (local.get $b2) (i32.const 0xA8)) (i32.le_u (local.get $b2) (i32.const 0xAB))))
                              (then
                                (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 101))
                                (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                (local.set $last_dash (i32.const 0)))
                              (else (if (i32.or (i32.and (i32.ge_u (local.get $b2) (i32.const 0x8C)) (i32.le_u (local.get $b2) (i32.const 0x8F)))
                                          (i32.and (i32.ge_u (local.get $b2) (i32.const 0xAC)) (i32.le_u (local.get $b2) (i32.const 0xAF))))
                                (then
                                  (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 105))
                                  (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                  (local.set $last_dash (i32.const 0)))
                                (else (if (i32.or (i32.eq (local.get $b2) (i32.const 0x91)) (i32.eq (local.get $b2) (i32.const 0xB1)))
                                  (then
                                    (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 110))
                                    (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                    (local.set $last_dash (i32.const 0)))
                                  (else (if (i32.or
                                              (i32.or (i32.and (i32.ge_u (local.get $b2) (i32.const 0x92)) (i32.le_u (local.get $b2) (i32.const 0x96)))
                                                      (i32.eq (local.get $b2) (i32.const 0x98)))
                                              (i32.or (i32.and (i32.ge_u (local.get $b2) (i32.const 0xB2)) (i32.le_u (local.get $b2) (i32.const 0xB6)))
                                                      (i32.eq (local.get $b2) (i32.const 0xB8))))
                                    (then
                                      (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 111))
                                      (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                      (local.set $last_dash (i32.const 0)))
                                    (else (if (i32.or (i32.and (i32.ge_u (local.get $b2) (i32.const 0x99)) (i32.le_u (local.get $b2) (i32.const 0x9C)))
                                                (i32.and (i32.ge_u (local.get $b2) (i32.const 0xB9)) (i32.le_u (local.get $b2) (i32.const 0xBC))))
                                      (then
                                        (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 117))
                                        (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                        (local.set $last_dash (i32.const 0)))
                                      (else (if (i32.or (i32.eq (local.get $b2) (i32.const 0x9D))
                                                  (i32.or (i32.eq (local.get $b2) (i32.const 0xBD)) (i32.eq (local.get $b2) (i32.const 0xBF))))
                                        (then
                                          (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 121))
                                          (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                          (local.set $last_dash (i32.const 0)))
                                        (else (if (i32.or (i32.eq (local.get $b2) (i32.const 0x86)) (i32.eq (local.get $b2) (i32.const 0xA6)))
                                          (then
                                            (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 97))
                                            (i32.store8 (i32.add (local.get $dst) (i32.add (local.get $o) (i32.const 1))) (i32.const 101))
                                            (local.set $o (i32.add (local.get $o) (i32.const 2)))
                                            (local.set $last_dash (i32.const 0)))))))))))))))))))))
                      (else
                        ;; UTF-8 Latin étendu A (0xC5 : Œ/œ -> oe, Ÿ -> y)
                        (if (i32.and (i32.eq (local.get $b) (i32.const 0xC5))
                              (i32.lt_u (i32.add (local.get $ts) (i32.const 1)) (local.get $te)))
                          (then
                            (local.set $step (i32.const 2))
                            (local.set $b2 (i32.load8_u (i32.add (local.get $ts) (i32.const 1))))
                            (if (i32.or (i32.eq (local.get $b2) (i32.const 0x92)) (i32.eq (local.get $b2) (i32.const 0x93)))
                              (then
                                (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 111))
                                (i32.store8 (i32.add (local.get $dst) (i32.add (local.get $o) (i32.const 1))) (i32.const 101))
                                (local.set $o (i32.add (local.get $o) (i32.const 2)))
                                (local.set $last_dash (i32.const 0)))
                              (else (if (i32.eq (local.get $b2) (i32.const 0xB8))
                                (then
                                  (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 121))
                                  (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                  (local.set $last_dash (i32.const 0)))))))
                          (else
                            ;; Apostrophe typographique UTF-8 (E2 80 98 / 99) -> '-'
                            (if (i32.and
                                  (i32.le_u (i32.add (local.get $ts) (i32.const 3)) (local.get $te))
                                  (i32.and (i32.eq (local.get $b) (i32.const 0xE2))
                                    (i32.and (i32.eq (i32.load8_u (i32.add (local.get $ts) (i32.const 1))) (i32.const 0x80))
                                      (i32.or (i32.eq (i32.load8_u (i32.add (local.get $ts) (i32.const 2))) (i32.const 0x98))
                                              (i32.eq (i32.load8_u (i32.add (local.get $ts) (i32.const 2))) (i32.const 0x99))))))
                              (then
                                (local.set $step (i32.const 3))
                                (if (i32.eqz (local.get $last_dash))
                                  (then
                                    (i32.store8 (i32.add (local.get $dst) (local.get $o)) (i32.const 45))
                                    (local.set $o (i32.add (local.get $o) (i32.const 1)))
                                    (local.set $last_dash (i32.const 1)))))
                              (else
                                (local.set $step (call $utf8_step (local.get $b)))))))))))))))
        (local.set $ts (i32.add (local.get $ts) (local.get $step)))
        (br $next)))

    (if (i32.and (i32.gt_u (local.get $o) (i32.const 0))
          (i32.eq (i32.load8_u (i32.add (local.get $dst) (i32.sub (local.get $o) (i32.const 1)))) (i32.const 45)))
      (then (local.set $o (i32.sub (local.get $o) (i32.const 1)))))
    (local.get $o))

  (func (export "sy_process") (param $ptr i32) (param $len i32) (result i64)
    (local $end i32) (local $fm_start i32) (local $fm_end i32)
    (local $cur i32) (local $le i32) (local $next i32) (local $b i32)
    (local $tags_line_start i32) (local $tags_block_nl_start i32) (local $found_tags i32)
    (local $vs i32) (local $ve i32) (local $p i32) (local $tok_s i32)
    (local $ls i32) (local $has_item i32)
    (local $tag_ptrs i32) (local $tag_lens i32) (local $tag_count i32)
    (local $scratch i32) (local $scratch_off i32) (local $nlen i32) (local $ndst i32)
    (local $k i32) (local $dup i32) (local $j i32)
    (local $kp i32) (local $kl i32) (local $jp i32) (local $jl i32)
    (local $out i32) (local $o i32)

    (local.set $end (i32.add (local.get $ptr) (local.get $len)))
    (if (i32.lt_u (local.get $len) (i32.const 8))
      (then (return (i64.or (i64.shl (i64.extend_i32_u (local.get $ptr)) (i64.const 32)) (i64.extend_i32_u (local.get $len))))))

    ;; Vérifie l'ouverture exacte "---\n" ou "---\r\n"
    (if (i32.eqz (i32.and
          (i32.eq (i32.load8_u (local.get $ptr)) (i32.const 45))
          (i32.and
            (i32.eq (i32.load8_u (i32.add (local.get $ptr) (i32.const 1))) (i32.const 45))
            (i32.eq (i32.load8_u (i32.add (local.get $ptr) (i32.const 2))) (i32.const 45)))))
      (then (return (i64.or (i64.shl (i64.extend_i32_u (local.get $ptr)) (i64.const 32)) (i64.extend_i32_u (local.get $len))))))

    (local.set $b (i32.load8_u (i32.add (local.get $ptr) (i32.const 3))))
    (if (i32.eq (local.get $b) (i32.const 10))
      (then (local.set $fm_start (i32.add (local.get $ptr) (i32.const 4))))
      (else
        (if (i32.and (i32.eq (local.get $b) (i32.const 13))
              (i32.eq (i32.load8_u (i32.add (local.get $ptr) (i32.const 4))) (i32.const 10)))
          (then (local.set $fm_start (i32.add (local.get $ptr) (i32.const 5))))
          (else (return (i64.or (i64.shl (i64.extend_i32_u (local.get $ptr)) (i64.const 32)) (i64.extend_i32_u (local.get $len))))))))

    ;; Cherche la fermeture "---" et la clé "tags:"
    (local.set $cur (local.get $fm_start))
    (local.set $fm_end (i32.const 0))
    (block $scan_done
      (loop $scan
        (br_if $scan_done (i32.ge_u (local.get $cur) (local.get $end)))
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

        (if (call $is_fence (local.get $cur) (local.get $le))
          (then
            (local.set $fm_end (local.get $cur))
            (br $scan_done)))

        (if (i32.and (i32.eqz (local.get $found_tags)) (call $is_tags_key (local.get $cur) (local.get $le)))
          (then
            (local.set $found_tags (i32.const 1))
            (local.set $tags_line_start (local.get $cur))))

        (local.set $cur (local.get $next))
        (br $scan)))

    (if (i32.or (i32.eqz (local.get $fm_end)) (i32.eqz (local.get $found_tags)))
      (then (return (i64.or (i64.shl (i64.extend_i32_u (local.get $ptr)) (i64.const 32)) (i64.extend_i32_u (local.get $len))))))

    ;; Détermine la borne de fin de la ligne `tags:`
    (local.set $le (local.get $tags_line_start))
    (block $teol
      (loop $tel
        (br_if $teol (i32.ge_u (local.get $le) (local.get $fm_end)))
        (local.set $b (i32.load8_u (local.get $le)))
        (br_if $teol (i32.or (i32.eq (local.get $b) (i32.const 10)) (i32.eq (local.get $b) (i32.const 13))))
        (local.set $le (i32.add (local.get $le) (i32.const 1)))
        (br $tel)))
    (local.set $next (local.get $le))
    (if (i32.and (i32.lt_u (local.get $next) (local.get $fm_end)) (i32.eq (i32.load8_u (local.get $next)) (i32.const 13)))
      (then (local.set $next (i32.add (local.get $next) (i32.const 1)))))
    (if (i32.and (i32.lt_u (local.get $next) (local.get $fm_end)) (i32.eq (i32.load8_u (local.get $next)) (i32.const 10)))
      (then (local.set $next (i32.add (local.get $next) (i32.const 1)))))

    (local.set $tag_ptrs (call $alloc (i32.const 4096)))
    (local.set $tag_lens (call $alloc (i32.const 4096)))
    (local.set $scratch (call $alloc (i32.add (local.get $len) (i32.const 256))))

    ;; Analyse la valeur après "tags:" sur cette ligne
    (local.set $vs (i32.add (local.get $tags_line_start) (i32.const 5)))
    (local.set $ve (local.get $le))
    (block $vtrim
      (loop $vt
        (br_if $vtrim (i32.ge_u (local.get $vs) (local.get $ve)))
        (br_if $vtrim (i32.eqz (call $is_hspace (i32.load8_u (local.get $vs)))))
        (local.set $vs (i32.add (local.get $vs) (i32.const 1)))
        (br $vt)))
    (block $vrtrim
      (loop $vrt
        (br_if $vrtrim (i32.le_u (local.get $ve) (local.get $vs)))
        (br_if $vrtrim (i32.eqz (call $is_hspace (i32.load8_u (i32.sub (local.get $ve) (i32.const 1))))))
        (local.set $ve (i32.sub (local.get $ve) (i32.const 1)))
        (br $vrt)))

    (local.set $tags_block_nl_start (local.get $le))

    (if (i32.lt_u (local.get $vs) (local.get $ve))
      (then
        ;; Syntaxe inline `[a, b]` ou `a, b`
        (if (i32.eq (i32.load8_u (local.get $vs)) (i32.const 91))
          (then (local.set $vs (i32.add (local.get $vs) (i32.const 1)))))
        (if (i32.and (i32.gt_u (local.get $ve) (local.get $vs))
              (i32.eq (i32.load8_u (i32.sub (local.get $ve) (i32.const 1))) (i32.const 93)))
          (then (local.set $ve (i32.sub (local.get $ve) (i32.const 1)))))
        (local.set $p (local.get $vs))
        (local.set $tok_s (local.get $vs))
        (block $split_done
          (loop $split
            (local.set $b (select (i32.const 44) (i32.load8_u (local.get $p)) (i32.ge_u (local.get $p) (local.get $ve))))
            (if (i32.or (i32.ge_u (local.get $p) (local.get $ve)) (i32.eq (local.get $b) (i32.const 44)))
              (then
                (local.set $ndst (i32.add (local.get $scratch) (local.get $scratch_off)))
                (local.set $nlen (call $normalize_tag (local.get $tok_s) (local.get $p) (local.get $ndst)))
                (if (i32.and (i32.gt_u (local.get $nlen) (i32.const 0)) (i32.lt_u (local.get $tag_count) (i32.const 1024)))
                  (then
                    (local.set $dup (i32.const 0))
                    (local.set $k (i32.const 0))
                    (block $chk
                      (loop $cl
                        (br_if $chk (i32.ge_u (local.get $k) (local.get $tag_count)))
                        (if (i32.eqz (call $cmp_slice
                              (i32.load (i32.add (local.get $tag_ptrs) (i32.shl (local.get $k) (i32.const 2))))
                              (i32.load (i32.add (local.get $tag_lens) (i32.shl (local.get $k) (i32.const 2))))
                              (local.get $ndst) (local.get $nlen)))
                          (then (local.set $dup (i32.const 1)) (br $chk)))
                        (local.set $k (i32.add (local.get $k) (i32.const 1)))
                        (br $cl)))
                    (if (i32.eqz (local.get $dup))
                      (then
                        (i32.store (i32.add (local.get $tag_ptrs) (i32.shl (local.get $tag_count) (i32.const 2))) (local.get $ndst))
                        (i32.store (i32.add (local.get $tag_lens) (i32.shl (local.get $tag_count) (i32.const 2))) (local.get $nlen))
                        (local.set $tag_count (i32.add (local.get $tag_count) (i32.const 1)))
                        (local.set $scratch_off (i32.add (local.get $scratch_off) (local.get $nlen)))))))
                (local.set $tok_s (i32.add (local.get $p) (i32.const 1)))))
            (br_if $split_done (i32.ge_u (local.get $p) (local.get $ve)))
            (local.set $p (i32.add (local.get $p) (i32.const 1)))
            (br $split))))
      (else
        ;; Liste YAML multiligne (`  - tag`)
        (local.set $cur (local.get $next))
        (block $ml_done
          (loop $ml
            (br_if $ml_done (i32.ge_u (local.get $cur) (local.get $fm_end)))
            (local.set $le (local.get $cur))
            (block $meol
              (loop $mel
                (br_if $meol (i32.ge_u (local.get $le) (local.get $fm_end)))
                (local.set $b (i32.load8_u (local.get $le)))
                (br_if $meol (i32.or (i32.eq (local.get $b) (i32.const 10)) (i32.eq (local.get $b) (i32.const 13))))
                (local.set $le (i32.add (local.get $le) (i32.const 1)))
                (br $mel)))
            (local.set $ls (local.get $cur))
            (block $ls_trim
              (loop $lst
                (br_if $ls_trim (i32.ge_u (local.get $ls) (local.get $le)))
                (br_if $ls_trim (i32.eqz (call $is_hspace (i32.load8_u (local.get $ls)))))
                (local.set $ls (i32.add (local.get $ls) (i32.const 1)))
                (br $lst)))
            (local.set $has_item (i32.and
              (i32.lt_u (i32.add (local.get $ls) (i32.const 1)) (local.get $le))
              (i32.and
                (i32.eq (i32.load8_u (local.get $ls)) (i32.const 45))
                (call $is_hspace (i32.load8_u (i32.add (local.get $ls) (i32.const 1)))))))
            (br_if $ml_done (i32.eqz (local.get $has_item)))
            (local.set $ndst (i32.add (local.get $scratch) (local.get $scratch_off)))
            (local.set $nlen (call $normalize_tag (i32.add (local.get $ls) (i32.const 2)) (local.get $le) (local.get $ndst)))
            (if (i32.and (i32.gt_u (local.get $nlen) (i32.const 0)) (i32.lt_u (local.get $tag_count) (i32.const 1024)))
              (then
                (local.set $dup (i32.const 0))
                (local.set $k (i32.const 0))
                (block $mchk
                  (loop $mcl
                    (br_if $mchk (i32.ge_u (local.get $k) (local.get $tag_count)))
                    (if (i32.eqz (call $cmp_slice
                          (i32.load (i32.add (local.get $tag_ptrs) (i32.shl (local.get $k) (i32.const 2))))
                          (i32.load (i32.add (local.get $tag_lens) (i32.shl (local.get $k) (i32.const 2))))
                          (local.get $ndst) (local.get $nlen)))
                      (then (local.set $dup (i32.const 1)) (br $mchk)))
                    (local.set $k (i32.add (local.get $k) (i32.const 1)))
                    (br $mcl)))
                (if (i32.eqz (local.get $dup))
                  (then
                    (i32.store (i32.add (local.get $tag_ptrs) (i32.shl (local.get $tag_count) (i32.const 2))) (local.get $ndst))
                    (i32.store (i32.add (local.get $tag_lens) (i32.shl (local.get $tag_count) (i32.const 2))) (local.get $nlen))
                    (local.set $tag_count (i32.add (local.get $tag_count) (i32.const 1)))
                    (local.set $scratch_off (i32.add (local.get $scratch_off) (local.get $nlen)))))))
            (local.set $tags_block_nl_start (local.get $le))
            (local.set $cur (local.get $le))
            (if (i32.and (i32.lt_u (local.get $cur) (local.get $fm_end)) (i32.eq (i32.load8_u (local.get $cur)) (i32.const 13)))
              (then (local.set $cur (i32.add (local.get $cur) (i32.const 1)))))
            (if (i32.and (i32.lt_u (local.get $cur) (local.get $fm_end)) (i32.eq (i32.load8_u (local.get $cur)) (i32.const 10)))
              (then (local.set $cur (i32.add (local.get $cur) (i32.const 1)))))
            (br $ml)))))

    ;; Tri par insertion lexicographique des tags
    (local.set $k (i32.const 1))
    (block $sort_done
      (loop $sort_outer
        (br_if $sort_done (i32.ge_u (local.get $k) (local.get $tag_count)))
        (local.set $kp (i32.load (i32.add (local.get $tag_ptrs) (i32.shl (local.get $k) (i32.const 2)))))
        (local.set $kl (i32.load (i32.add (local.get $tag_lens) (i32.shl (local.get $k) (i32.const 2)))))
        (local.set $j (local.get $k))
        (block $in_done
          (loop $in_loop
            (br_if $in_done (i32.eqz (local.get $j)))
            (local.set $jp (i32.load (i32.add (local.get $tag_ptrs) (i32.shl (i32.sub (local.get $j) (i32.const 1)) (i32.const 2)))))
            (local.set $jl (i32.load (i32.add (local.get $tag_lens) (i32.shl (i32.sub (local.get $j) (i32.const 1)) (i32.const 2)))))
            (br_if $in_done (i32.le_s (call $cmp_slice (local.get $jp) (local.get $jl) (local.get $kp) (local.get $kl)) (i32.const 0)))
            (i32.store (i32.add (local.get $tag_ptrs) (i32.shl (local.get $j) (i32.const 2))) (local.get $jp))
            (i32.store (i32.add (local.get $tag_lens) (i32.shl (local.get $j) (i32.const 2))) (local.get $jl))
            (local.set $j (i32.sub (local.get $j) (i32.const 1)))
            (br $in_loop)))
        (i32.store (i32.add (local.get $tag_ptrs) (i32.shl (local.get $j) (i32.const 2))) (local.get $kp))
        (i32.store (i32.add (local.get $tag_lens) (i32.shl (local.get $j) (i32.const 2))) (local.get $kl))
        (local.set $k (i32.add (local.get $k) (i32.const 1)))
        (br $sort_outer)))

    ;; Reconstruit la sortie : préfixe + "tags: [...]" + suffixe (fin du frontmatter + corps intact)
    (local.set $out (call $alloc (i32.add (i32.mul (local.get $len) (i32.const 2)) (i32.const 256))))
    (local.set $p (local.get $ptr))
    (block $cp1_done
      (loop $cp1
        (br_if $cp1_done (i32.ge_u (local.get $p) (local.get $tags_line_start)))
        (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.load8_u (local.get $p)))
        (local.set $o (i32.add (local.get $o) (i32.const 1)))
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (br $cp1)))

    ;; "tags: ["
    (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.const 116))
    (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 1))) (i32.const 97))
    (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 2))) (i32.const 103))
    (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 3))) (i32.const 115))
    (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 4))) (i32.const 58))
    (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 5))) (i32.const 32))
    (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 6))) (i32.const 91))
    (local.set $o (i32.add (local.get $o) (i32.const 7)))

    (local.set $k (i32.const 0))
    (block $wr_done
      (loop $wr
        (br_if $wr_done (i32.ge_u (local.get $k) (local.get $tag_count)))
        (if (i32.gt_u (local.get $k) (i32.const 0))
          (then
            (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.const 44))
            (i32.store8 (i32.add (local.get $out) (i32.add (local.get $o) (i32.const 1))) (i32.const 32))
            (local.set $o (i32.add (local.get $o) (i32.const 2)))))
        (local.set $kp (i32.load (i32.add (local.get $tag_ptrs) (i32.shl (local.get $k) (i32.const 2)))))
        (local.set $kl (i32.load (i32.add (local.get $tag_lens) (i32.shl (local.get $k) (i32.const 2)))))
        (local.set $j (i32.const 0))
        (block $tw_done
          (loop $tw
            (br_if $tw_done (i32.ge_u (local.get $j) (local.get $kl)))
            (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.load8_u (i32.add (local.get $kp) (local.get $j))))
            (local.set $o (i32.add (local.get $o) (i32.const 1)))
            (local.set $j (i32.add (local.get $j) (i32.const 1)))
            (br $tw)))
        (local.set $k (i32.add (local.get $k) (i32.const 1)))
        (br $wr)))

    (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.const 93))
    (local.set $o (i32.add (local.get $o) (i32.const 1)))

    (local.set $p (local.get $tags_block_nl_start))
    (block $cp2_done
      (loop $cp2
        (br_if $cp2_done (i32.ge_u (local.get $p) (local.get $end)))
        (i32.store8 (i32.add (local.get $out) (local.get $o)) (i32.load8_u (local.get $p)))
        (local.set $o (i32.add (local.get $o) (i32.const 1)))
        (local.set $p (i32.add (local.get $p) (i32.const 1)))
        (br $cp2)))

    (i64.or (i64.shl (i64.extend_i32_u (local.get $out)) (i64.const 32)) (i64.extend_i32_u (local.get $o)))))
