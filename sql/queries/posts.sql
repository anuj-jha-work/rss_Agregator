-- name: CreatePost :exec
insert into posts (
    id,
    created_at,
    updated_at,
    title,
    description,
    published_at,
    url,
    feed_id
)
values ($1, $2, $3, $4, $5, $6, $7, $8)
on conflict (url) do nothing;

-- name: GetPostsForUser :many
select posts.* from posts
join feed_follows on posts.feed_id = feed_follows.feed_id
where feed_follows.user_id = sqlc.arg(user_id)
  and (sqlc.narg(feed_id)::uuid is null or posts.feed_id = sqlc.narg(feed_id)::uuid)
  and (
    sqlc.arg(search)::text = ''
    or strpos(lower(posts.title), lower(sqlc.arg(search)::text)) > 0
    or strpos(lower(coalesce(posts.description, '')), lower(sqlc.arg(search)::text)) > 0
  )
order by posts.published_at desc, posts.id desc
limit sqlc.arg(page_limit)::int offset sqlc.arg(page_offset)::int;
